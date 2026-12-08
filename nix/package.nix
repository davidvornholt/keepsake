# keepsake, compiled the same way as `bun run install:user`, with the programs it
# runs on its PATH and its agent skill in share/keepsake/skills/<skill>.
# passthru.skills names it.
{
  bun,
  callPackage,
  exiftool,
  imagemagick,
  lib,
  makeWrapper,
  stdenvNoCC,
  version,
}:
let
  pname = "keepsake";
  # The files git doesn't ignore; package-source.nix says what that protects.
  src = import ./package-source.nix { inherit lib; } ../.;
  skills = builtins.attrNames (
    lib.filterAttrs (_name: type: type == "directory") (builtins.readDir ../apps/cli/skills)
  );
  # The CLI's runtime dependencies only; the compiled binary bundles them.
  nodeModules = callPackage ./bun-lock-deps.nix {
    inherit bun src;
    name = "${pname}-node-modules";
  };
in
stdenvNoCC.mkDerivation {
  inherit pname version src;
  nativeBuildInputs = [
    bun
    makeWrapper
  ];
  dontConfigure = true;
  buildPhase = ''
    runHook preBuild
    export HOME=$TMPDIR
    cp -r --no-preserve=mode ${nodeModules}/. .
    cd apps/cli
    bun run build
    runHook postBuild
  '';
  installPhase = ''
    runHook preInstall
    install -Dm755 dist/keepsake "$out/libexec/keepsake"
    # The photos command, which publishing needs, comes from the caller's PATH.
    makeWrapper "$out/libexec/keepsake" "$out/bin/keepsake" --prefix PATH : ${
      lib.makeBinPath [
        exiftool
        imagemagick
      ]
    }
    mkdir -p "$out/share/${pname}"
    cp -r skills "$out/share/${pname}/skills"
    runHook postInstall
  '';
  # Bun appends the bundled program to its own executable; leave it intact.
  dontStrip = true;
  dontPatchELF = true;
  # The Standards workflow builds this package, so a binary that can't start,
  # or skills installed differently from apps/cli/skills, fail `check`. The
  # comparison reads the skills unfiltered, so it also catches a tracked skill
  # file that a .gitignore line keeps out of src.
  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    HOME=$TMPDIR $out/bin/keepsake --help >/dev/null
    diff -r ${../apps/cli/skills} "$out/share/${pname}/skills"
    runHook postInstallCheck
  '';

  passthru = { inherit nodeModules skills; };
  meta = {
    description = "Command-line tool that makes an album of finished photos from a folder of them";
    homepage = "https://github.com/davidvornholt/keepsake";
    license = lib.licenses.mit;
    mainProgram = "keepsake";
    platforms = lib.platforms.linux;
  };
}
