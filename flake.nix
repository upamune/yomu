{
  description = "yomu development and verification";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      inherit (nixpkgs) lib;
      eachSystem = lib.genAttrs [
        "aarch64-darwin"
        "x86_64-linux"
        "aarch64-linux"
      ];
      forSystem =
        system:
        let
          pkgs = import nixpkgs { inherit system; };
          tools = import ./nix/tools.nix { inherit pkgs; };
          versions = (builtins.fromTOML (builtins.readFile ./mise.toml)).tools;
          linux = pkgs.stdenv.hostPlatform.isLinux;
          # Keep the default shell free of Android SDK downloads and licensing.
          android = import ./nix/android.nix { inherit nixpkgs system pkgs; };
          shell =
            mobile:
            assert lib.assertMsg (
              pkgs.nodejs_24.version == versions.node && pkgs.bun.version == versions.bun
            ) "Update the nixpkgs lock and mise.toml together";
            pkgs.mkShell (
              {
                packages =
                  [
                    pkgs.nodejs_24
                    pkgs.bun
                    pkgs.python3
                    pkgs.mise
                    pkgs.gitMinimal
                    pkgs.curl
                    pkgs.clang
                    pkgs.age
                    pkgs.whisper-cpp
                    pkgs.ffmpeg-headless
                    tools.blood
                    tools.lean
                    tools.cccc
                  ]
                  ++ lib.optionals linux [ pkgs.chromium ]
                  ++ lib.optionals mobile [ pkgs.gh ];
                buildInputs = lib.optionals pkgs.stdenv.hostPlatform.isDarwin [ pkgs.apple-sdk ];
                YOMU_WHISPER_MODEL = pkgs.fetchurl {
                  url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base-q5_1.bin";
                  sha256 = "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898";
                };
                YOMU_WHISPER_CLI = "${pkgs.whisper-cpp}/bin/whisper-cli";
                YOMU_FFMPEG = "${pkgs.ffmpeg-headless}/bin/ffmpeg";
                YOMU_BLOOD_ROOT = tools.blood;
                YOMU_TEMPO_BLOOD_ROOT = tools.tempoBlood;
                YOMU_CCCC = "${tools.cccc}/bin/cccc";
                # mise is only the task runner here. Do not install personal
                # tools or replace the runtimes pinned by flake.lock.
                MISE_DISABLE_TOOLS = "node,bun";
                MISE_AUTO_INSTALL = "0";
                MISE_LOCKFILE = "0";
                shellHook = ''
                  export PATH="$PWD/bin:$PATH"
                  export MISE_CONFIG_DIR="$PWD/.local/mise/config"
                  export MISE_DATA_DIR="$PWD/.local/mise/data"
                  export MISE_STATE_DIR="$PWD/.local/mise/state"
                  export MISE_CACHE_DIR="$PWD/.local/mise/cache"
                  export MISE_TRUSTED_CONFIG_PATHS="$PWD/mise.toml"
                  ${lib.optionalString mobile android.init}
                  ${pkgs.bash}/bin/bash ${./nix/setup.sh} || exit 1
                '';
              }
              // lib.optionalAttrs linux {
                YOMU_CHROMIUM = lib.getExe pkgs.chromium;
              }
              // lib.optionalAttrs mobile android.env
            );
        in
        {
          devShells = {
            default = shell false;
            android = shell true;
          };
          packages = {
            inherit (tools) blood lean cccc;
          };
          checks.toolchain =
            pkgs.runCommand "yomu-toolchain"
              {
                nativeBuildInputs = [
                  pkgs.nodejs_24
                  pkgs.bun
                  pkgs.clang
                  tools.lean
                  tools.cccc
                ];
                buildInputs = lib.optionals pkgs.stdenv.hostPlatform.isDarwin [ pkgs.apple-sdk ];
                YOMU_BLOOD_ROOT = tools.blood;
              }
              ''
                test "$(node -p process.versions.node)" = "${versions.node}"
                node -e 'new (require("node:sqlite").DatabaseSync)(":memory:").close()'
                test "$(bun --version)" = "${versions.bun}"
                lean --version | grep -F '4.14.0'
                cccc --version | grep -F '1.8.5'
                export HOME="$TMPDIR"
                cp -R ${./engine} engine
                bash engine/build.sh
                test -x .local/yomu-engine
                touch "$out"
              '';
        };
    in
    {
      devShells = eachSystem (system: (forSystem system).devShells);
      packages = eachSystem (system: (forSystem system).packages);
      checks = eachSystem (system: (forSystem system).checks);
    };
}
