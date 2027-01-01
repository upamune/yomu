{ pkgs }:
let
  inherit (pkgs) lib fetchurl;
  ci = builtins.fromJSON (builtins.readFile ./ci-hashes.json);
  platform =
    {
      aarch64-darwin = {
        blood = "macos-arm64";
        bloodHash = "sha256-+dCMZiMuzyCsm1dlPpVW/R8h6VbnLK4rp8+CnjA+foY=";
        pulseBloodHash = "sha256-0FepiXMal11o2jIqXO5Ua3Lf9aBVOumn3wvzzb4r8Cg=";
        lean = "darwin_aarch64";
        leanHash = "sha256-7Gi4Q+0bryehkIpR2TDjsnLu20zpyJQUt+rHaSuiNZc=";
        cccc = "aarch64-apple-darwin";
        ccccHash = "486ded852eaa3483956acde058e32b3616a4883c84ba1f424852680e61963801";
      };
      aarch64-linux = {
        blood = "linux-arm64";
        bloodHash = "sha256-fYnDc7kyrjGMAiZE5xAfqaLNeS/yk+dgEsGavMW1ECU=";
        pulseBloodHash = "sha256-Xft1E8lRuAaqMsr2wr/t79B+UJVxY0Yk9fJwYq0hmHA=";
        lean = "linux_aarch64";
        leanHash = "sha256-bOlWzi0rm1BAdbuxDjDKHXdrC7iz0rZ7PCj2ZuoSSuI=";
        cccc = "aarch64-unknown-linux-musl";
        ccccHash = "62004c8f7bfd5c452a5e0afe54248919d7f3156ab707c24d33715566ffc3182e";
      };
      x86_64-linux = {
        blood = "linux-x86_64";
        bloodHash = "sha256-m3lTfWCWdHl56h1j2SoUqs1KBBq44bTG6OdDKatCEIM=";
        pulseBloodHash = "sha256-SNhVlUCDERKuNdVpnbmQ7sUXZWbu6OOsKVBf005iweY=";
        lean = "linux";
        leanHash = ci.leanHash;
        cccc = "x86_64-unknown-linux-musl";
        ccccHash = ci.ccccHash;
      };
    }
    .${pkgs.stdenv.hostPlatform.system};

  # Keep the upstream tool layouts. Blood resolves its standard library next to
  # the executable, and Lean resolves imports relative to its installation.
  unpack =
    name: attrs: script:
    pkgs.runCommand name attrs ''
      mkdir -p "$out"
      cd "$out"
      ${script}
    '';
  patchLoader =
    binary:
    lib.optionalString pkgs.stdenv.hostPlatform.isLinux ''
      patchelf --set-interpreter ${pkgs.stdenv.cc.bintools.dynamicLinker} \
        --add-rpath ${
          lib.makeLibraryPath [
            pkgs.stdenv.cc.cc.lib
            pkgs.zlib
          ]
        } ${binary}
    '';
  mkBlood =
    {
      version,
      rev,
      compilerHash,
      sourceHash,
    }:
    unpack "blood-${version}"
      {
        nativeBuildInputs = lib.optionals pkgs.stdenv.hostPlatform.isLinux [
          pkgs.patchelf
          pkgs.makeWrapper
        ];
        compiler = fetchurl {
          url = "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-${platform.blood}.tar.gz";
          hash = compilerHash;
        };
        source = fetchurl {
          url = "https://github.com/anomalyco/blood/archive/${rev}.tar.gz";
          hash = sourceHash;
        };
      }
      ''
        tar xzf "$compiler" ${lib.optionalString pkgs.stdenv.hostPlatform.isLinux "--exclude=std-store"}
        tar xzf "$source" --strip-components=1 --wildcards '*/pkg/xml/*'
        ${patchLoader "blood"}
        ${lib.optionalString pkgs.stdenv.hostPlatform.isLinux ''
          # Blood prefers versioned clang binaries and can invoke ld directly.
          # Keep both links on the Nix wrapper so it supplies the CRT and libc.
          wrapProgram "$out/blood" \
            --set BLOOD_CC ${pkgs.clang}/bin/clang \
            --set BLOOD_DIRECT_LD 0 \
            --prefix PATH : ${
              lib.makeBinPath [
                pkgs.clang
                pkgs.binutils
              ]
            }
          # A Blood sysroot is sealed to its compiler image. Patching the
          # ELF interpreter changes that image, so seal a matching sysroot.
          mkdir "$TMPDIR/src"
          tar xzf "$source" -C "$TMPDIR/src" --strip-components=1
          (cd "$TMPDIR/src" && HOME="$TMPDIR" "$out/blood" build --std-store "$out/std-store")
        ''}
        mkdir -p bin
        ln -s ../blood bin/blood
      '';
in
{
  blood = mkBlood {
    version = "0.0.29";
    rev = "e81cbcb1b714fe58b5f7105029795fb684385674";
    compilerHash = platform.bloodHash;
    sourceHash = "sha256-kK2stWWgl6gzTDgZbkTlrM4NrYP9rh+NggU0KYHgY+k=";
  };

  # Pulse v0.1.3 pins Blood 0.0.26; drop once Pulse upgrades to 0.0.28.
  pulseBlood = mkBlood {
    version = "0.0.26";
    rev = "5e39bf1df33b6f948a10ad29dc8060682bf0233d";
    compilerHash = platform.pulseBloodHash;
    sourceHash = "sha256-NvsgjVi9b4x0nKPVQP0Wo/o5qdUPeEVjUMf+cr8T9qw=";
  };

  lean =
    unpack "lean-4.14.0"
      {
        nativeBuildInputs = [
          pkgs.zstd
        ] ++ lib.optionals pkgs.stdenv.hostPlatform.isLinux [ pkgs.patchelf ];
        archive = fetchurl {
          url = "https://github.com/leanprover/lean4/releases/download/v4.14.0/lean-4.14.0-${platform.lean}.tar.zst";
          hash = platform.leanHash;
        };
      }
      ''
        # Only expose the proof interpreter. Lean also ships clang, llvm-ar
        # and ld.lld, which would otherwise override the Nix link tools.
        tar --zstd -xf "$archive" --strip-components=1 --wildcards \
          '*/bin/lean' '*/lib/*' '*/LICENSE*'
        ${patchLoader "bin/lean"}
      '';

  cccc =
    unpack "cccc-1.8.5"
      {
        archive = fetchurl {
          url = "https://github.com/moznion/cccc/releases/download/v1.8.5/cccc-v1.8.5-${platform.cccc}.tar.gz";
          sha256 = platform.ccccHash;
        };
      }
      ''
        mkdir bin
        tar xzf "$archive" -C bin
        test -x bin/cccc
      '';
}
