{
  nixpkgs,
  system,
  pkgs,
}:
let
  # nixpkgs uses this same opt-in when composing Android SDK packages.
  withSdk = builtins.getEnv "NIXPKGS_ACCEPT_ANDROID_SDK_LICENSE" == "1";
  androidPkgs = import nixpkgs {
    inherit system;
    config.allowUnfree = true;
  };
  sdk =
    (androidPkgs.androidenv.composeAndroidPackages {
      platformVersions = [ "36" ];
      buildToolsVersions = [ "36.0.0" ];
      includeEmulator = false;
      includeNDK = false;
      includeSystemImages = false;
    }).androidsdk;
in
{
  env =
    {
      JAVA_HOME = pkgs.jdk21.home;
    }
    // pkgs.lib.optionalAttrs withSdk {
      ANDROID_HOME = "${sdk}/libexec/android-sdk";
    };
  init = ''
    export ANDROID_HOME="''${ANDROID_HOME:-''${ANDROID_SDK_ROOT:-$HOME/${
      if pkgs.stdenv.hostPlatform.isDarwin then "Library/Android/sdk" else "Android/Sdk"
    }}}"
    export ANDROID_SDK_ROOT="$ANDROID_HOME"
    export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/build-tools/36.0.0:$PATH"
    if ! test -f "$ANDROID_HOME/platforms/android-36/android.jar" || ! test -x "$ANDROID_HOME/build-tools/36.0.0/aapt2"; then
      echo 'Android SDK 36 or Build Tools 36.0.0 missing. See apps/android/README.md.' >&2
      exit 1
    fi
    ${pkgs.lib.optionalString (withSdk && pkgs.stdenv.hostPlatform.isLinux) ''
      export GRADLE_OPTS="''${GRADLE_OPTS:-} -Dorg.gradle.project.android.aapt2FromMavenOverride=$ANDROID_HOME/build-tools/36.0.0/aapt2"
    ''}
  '';
}
