{ pkgs }:
let
  inherit (pkgs) lib fetchurl;
  platform =
    {
      aarch64-darwin = {
        blood = "macos-arm64";
        bloodHash = "sha256-8hGHioWeLCMKlSCSoQsHl5eDr8GNaKsyH06pJ8PjQ1U=";
        lean = "darwin_aarch64";
        leanHash = "sha256-7Gi4Q+0bryehkIpR2TDjsnLu20zpyJQUt+rHaSuiNZc=";
        cccc = "aarch64-apple-darwin";
        ccccHash = "486ded852eaa3483956acde058e32b3616a4883c84ba1f424852680e61963801";
      };
      aarch64-linux = {
        blood = "linux-arm64";
        bloodHash = "sha256-2RYk4ArHVg0hOxe24ORL0UdxCXGhWk+9aYW/bvtQbX4=";
        lean = "linux_aarch64";
        leanHash = "sha256-bOlWzi0rm1BAdbuxDjDKHXdrC7iz0rZ7PCj2ZuoSSuI=";
        cccc = "aarch64-unknown-linux-musl";
        ccccHash = "62004c8f7bfd5c452a5e0afe54248919d7f3156ab707c24d33715566ffc3182e";
      };
      x86_64-linux = {
        blood = "linux-x86_64";
        bloodHash = "sha256-Irx7SJZgffwNadq5HbVEFrlDZ7gWRud9EgVPaChm7Jo=";
        lean = "linux";
        leanHash = "sha256-Mg8Y59WCcdlfztdAUitaXtQbhbKvW/Doq5qNvDgORQo=";
        cccc = "x86_64-unknown-linux-musl";
        ccccHash = "7419ea8d8828c3d405694be400da1b21cdb854e9af1c10110d5d970bc1700094";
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
in
{
  blood =
    unpack "blood-0.0.23"
      {
        nativeBuildInputs = lib.optionals pkgs.stdenv.hostPlatform.isLinux [
          pkgs.patchelf
          pkgs.makeWrapper
        ];
        compiler = fetchurl {
          url = "https://github.com/anomalyco/blood/releases/download/v0.0.23/blood-0.0.23-${platform.blood}.tar.gz";
          hash = platform.bloodHash;
        };
        source = fetchurl {
          url = "https://github.com/anomalyco/blood/archive/f3fc22cb0beab5bef698feaf274a7d472deb61af.tar.gz";
          hash = "sha256-xgNUliwE9w6KRCwHl37fJE1Tg+LWJkad8CP55PxVtPk=";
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
