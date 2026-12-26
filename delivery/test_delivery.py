"""Offline tests. All network endpoints and TLS transports are mocked."""

import contextlib
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import socket
import ssl
import unittest
from unittest.mock import MagicMock, patch

import yomu_send as y

EXAMPLE = Path(__file__).with_name("example.json")
RAW = EXAMPLE.read_bytes()
ENV = {
    "YOMU_WEBHOOK_URL": "https://hooks.example.org/incoming?token=private",
    "YOMU_WEBHOOK_SECRET": "z" * 32,
    "YOMU_SMTP_HOST": "smtp.example.org",
    "YOMU_SMTP_FROM": "reader@example.org",
    "YOMU_OWNER_EMAIL": "owner+reader@example.org",
    "YOMU_SMTP_USER": "alice",
    "YOMU_SMTP_PASSWORD": "private",
}


@patch.dict(os.environ, ENV, clear=True)
class DeliveryTest(unittest.TestCase):
    def setUp(self):
        self.event = y.parse(RAW)

    def run_cli(self, channel, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = y.main([str(EXAMPLE), "--channel", channel, *args])
        return code, out.getvalue()

    @patch("socket.getaddrinfo", side_effect=AssertionError)
    @patch("socket.socket", side_effect=AssertionError)
    def test_default_offline(self, sock, dns):
        for channel in ("email", "webhook"):
            code, log = self.run_cli(channel)
            self.assertEqual(0, code)
            self.assertIn("dry-run", log)
            self.assertNotIn("private", log)
        sock.assert_not_called()
        dns.assert_not_called()

    def test_reject_unsafe_or_duplicate_data(self):
        for key, value in (("to", "bad@example.org"), ("title", "foo\r\nBcc: bar"),
                           ("id", "x\n"), ("type", "other"), ("articles", []),
                           ("articles", self.event["articles"] * 2)):
            with self.subTest(key=key), self.assertRaises(ValueError):
                y.parse(json.dumps(dict(self.event, **{key: value})).encode())
        for value in (RAW.replace(b'"id":', b'"id":"a","id":', 1),
                      RAW.replace(b"https:", b"file:"), RAW.replace(b"true", b"1")):
            with self.assertRaises(ValueError):
                y.parse(value)

    def test_invariants(self):
        cases = [
            dict(self.event, type="article.selected"),
            dict(self.event, articles=[dict(self.event["articles"][0], starred=True, highlighted=True)]),
        ]
        for item in cases:
            with self.assertRaises(ValueError):
                y.parse(json.dumps(item).encode())
        single = dict(self.event, type="article.selected", articles=self.event["articles"][:1])
        self.assertEqual(y.parse(json.dumps(single).encode()), single)

    @patch("yomu_send.public_tls")
    @patch("yomu_send.time.time", return_value=1800000000)
    def test_exact_signed_wire_bytes_and_path(self, clock, tls):
        transport = tls.return_value
        transport.makefile.return_value = io.BytesIO(b"HTTP/1.1 204 No Content\r\n\r\n")
        self.assertEqual(0, self.run_cli("webhook", "--send")[0])
        self.assertEqual(("hooks.example.org", 443), tls.call_args.args[:2])
        self.assertTrue(tls.call_args.args[2].check_hostname)
        data = b"".join(call.args[0] for call in transport.sendall.call_args_list)
        headers, body = data.split(b"\r\n\r\n", 1)
        self.assertEqual(RAW, body)
        expected = hmac.new(b"z" * 32, b"1800000000." + RAW, hashlib.sha256).hexdigest().encode()
        self.assertIn(b"X-Yomu-Signature: v1=" + expected, headers)
        self.assertIn(b"X-Yomu-Timestamp: 1800000000", headers)
        self.assertIn(b"Idempotency-Key: evt_example_001", headers)
        self.assertIn(b"POST /incoming?token=private HTTP/1.1", headers)

    @patch("yomu_send.public_tls")
    def test_no_redirect_or_secret_leak(self, tls):
        tls.return_value.makefile.return_value = io.BytesIO(
            b"HTTP/1.1 302 Redirect\r\nLocation: https://other.example.org/private\r\n\r\n")
        code, log = self.run_cli("webhook", "--send")
        self.assertEqual(1, code)
        self.assertNotIn("private", log)
        tls.assert_called_once()
        tls.side_effect = RuntimeError("private")
        self.assertNotIn("private", self.run_cli("webhook", "--send")[1])

    @patch("yomu_send.public_tls")
    def test_reject_untrusted_forms(self, tls):
        for url in ("http://example.org", "https://localhost/", "https://127.0.0.1/",
                    "https://user@external.example.org", "https://name.example.org:21",
                    "https://host.local", "https://example.org/#fragment"):
            with self.subTest(url=url), patch.dict(os.environ, YOMU_WEBHOOK_URL=url):
                self.assertEqual(1, self.run_cli("webhook", "--send")[0])
        tls.assert_not_called()

    @patch("socket.socket")
    @patch("socket.getaddrinfo")
    def test_mixed_dns_results_fail_closed(self, dns, sock):
        for ip in ("127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.1.2", "224.0.0.3", "::1", "fc00::1"):
            dns.return_value = [(2, 1, 6, "", (a, 443)) for a in ("8.8.8.8", ip)]
            with self.subTest(ip=ip), self.assertRaises(ValueError):
                y.public_tls("host.example.org", 443, ssl.create_default_context())
        sock.assert_not_called()

    @patch("socket.socket")
    @patch("socket.getaddrinfo")
    def test_connection_pinned_and_sni_preserved(self, dns, sock):
        addr = ("8.8.8.8", 443)
        dns.return_value = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", addr)]
        client = sock.return_value.__enter__.return_value
        client.getpeername.return_value = addr
        context = MagicMock()
        y.public_tls("host.example.org", 443, context)
        dns.assert_called_once()
        client.connect.assert_called_once_with(addr)
        context.wrap_socket.assert_called_once_with(client, server_hostname="host.example.org")

    @patch("yomu_send.OwnerSMTP")
    def test_one_owner_only_and_stable_message_id(self, cls):
        self.assertEqual(0, self.run_cli("email", "--send")[0])
        self.assertEqual(("smtp.example.org", 465), cls.call_args.args)
        self.assertTrue(cls.call_args.kwargs["context"].check_hostname)
        smtp = cls.return_value.__enter__.return_value
        sent = smtp.send_message.call_args
        self.assertEqual(["owner+reader@example.org"], sent.kwargs["to_addrs"])
        self.assertIn("★ フィヨルド", sent.args[0].get_content())
        self.assertIn("【注目】Foldable", sent.args[0].get_content())
        self.assertIn("https://example.org/fold", sent.args[0].get_content())
        self.assertEqual(sent.args[0]["Message-ID"], y.message(
            self.event, "reader@example.org", "owner@example.org")["Message-ID"])
        with patch.dict(os.environ, YOMU_OWNER_EMAIL="a@example.org,b@example.org"):
            self.assertEqual(1, self.run_cli("email", "--send")[0])
        cls.assert_called_once()


if __name__ == "__main__":
    unittest.main()
