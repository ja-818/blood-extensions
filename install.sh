#!/bin/sh
# Installs an extension made with blood-ext in your browser, or removes it. Without anything else, BloodNews:
#
#   curl -fsSL https://raw.githubusercontent.com/ja-818/blood-extensions/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/ja-818/blood-extensions/main/install.sh | sh -s -- remove bloodnews
#
# `blood-ext install` and `blood-ext remove` are this same script. On Linux it uses the way Chrome has
# for this: https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions
# Anywhere else Chrome only takes extensions from its store, so it leaves the last two clicks to you.
set -eu

SCRIPT=https://raw.githubusercontent.com/ja-818/blood-extensions/main/install.sh
BLOODNEWS=ja-818/bloodnews
MINE="${XDG_DATA_HOME:-$HOME/.local/share}/blood-ext" # What's installed: a folder each, with `about` and the key.
SYSTEM=${BLOOD_EXT_SYSTEM:-}                          # Only for tests: a folder to use instead of the real system.
SHARED="$SYSTEM/usr/local/share/blood-ext"
CHROME_LIST="$SYSTEM/usr/share/google-chrome/extensions"
CHROMIUM_LIST="$SYSTEM/usr/share/chromium/extensions"

say() { printf '%s\n' "$*" >&2; }
stop() { say "$*"; exit 1; }

usage() {
  stop "blood-ext install OWNER/REPO    install an extension from its latest release on GitHub
blood-ext install FILE.zip      install one you packed
blood-ext remove NAME           remove it

Add --yes to install without being asked."
}

# BloodNews -> bloodnews. Also what makes a name safe to use in a path.
# shellcheck disable=SC2018,SC2019
short() { printf '%s' "$1" | LC_ALL=C tr 'A-Z' 'a-z' | LC_ALL=C tr -cs 'a-z0-9' '-' | sed 's/^-//; s/-$//'; }

# Line $2 of what we know about the installed extension $1: name, version, where from, id or folder.
known() { [ ! -f "$MINE/$1/about" ] || sed -n "$2p" "$MINE/$1/about"; }

# The browsers that can take it, one per line: list|program|name. Not the ones from Snap or Flatpak,
# which can't see the system's folders.
browsers() {
  [ "$(uname)" = Linux ] || return 0
  for it in google-chrome-stable google-chrome chromium chromium-browser; do
    program=$(command -v "$it") || continue
    case $(readlink -f "$program") in */snap | */snap/*) continue ;; esac
    if head -c 2048 "$program" | LC_ALL=C grep -aq '^#!' && grep -aq '/snap/' "$program"; then continue; fi
    case $it in
      google-chrome*) echo "$CHROME_LIST|$program|Google Chrome" ;;
      *) echo "$CHROMIUM_LIST|$program|Chromium" ;;
    esac
  done | awk -F'|' '!seen[$1]++'
}

as_root() {
  if [ -n "$SYSTEM" ]; then "$@"
  elif command -v sudo >/dev/null; then sudo "$@"
  elif command -v doas >/dev/null; then doas "$@"
  else stop "This needs sudo, to add it to the browser's own folder. Nothing was changed."
  fi
}

# Puts the address of the extension's zip in $zip and where it came from in $from.
fetch() {
  case $1 in
    *.zip)
      [ -f "$1" ] || stop "There's no file $1."
      from=$1
      cp "$1" "$zip"
      return ;;
  esac
  repo=${1#https://}; repo=${repo#github.com/}; repo=${repo%/}; repo=${repo%.git}
  printf '%s' "$repo" | LC_ALL=C grep -Eqx '[A-Za-z0-9-]+/[A-Za-z0-9._-]+' || stop "I can't install \`$1\`. Give me OWNER/REPO from GitHub, or a .zip made with blood-ext pack."
  from=github.com/$repo
  say "Looking at $from..."
  curl -fsSL "${GITHUB_API_URL:-https://api.github.com}/repos/$repo/releases/latest" >"$work/release" 2>/dev/null ||
    stop "Couldn't find a release at $from. Check the name and your connection."
  url=$(tr ',' '\n' <"$work/release" | sed -n 's/.*"browser_download_url": *"\([^"]*\.zip\)".*/\1/p' | head -n 1)
  [ -n "$url" ] || stop "The latest release at $from has no .zip in it."
  curl -fsSL "$url" -o "$zip" || stop "Couldn't download $url."
}

# Reads manifest.json, and only takes the exact one blood-ext writes: same lines, same order, nothing
# more. So what we tell you it can do is all it can do. Prints the name, the version, the description
# and then its sites.
read_manifest() {
  [ "$(LC_ALL=C tr -d '\000-\011\013-\037\177' <"$1" | cksum)" = "$(cksum <"$1")" ] || return 1
  LC_ALL=C awk '
    function bad() { failed = 1; exit 1 }
    function line(text) { if (at > n || all[at++] != text) bad() }
    function value(before, after,    s) {
      s = all[at++]
      if (at > n + 1 || substr(s, 1, length(before)) != before) bad()
      s = substr(s, length(before) + 1)
      if (length(s) < length(after) || substr(s, length(s) - length(after) + 1) != after) bad()
      s = substr(s, 1, length(s) - length(after))
      if (s !~ /^([^"\\]|\\["\\\/bfnrtu])*$/) bad()
      return s
    }
    # The addresses of a list, up to its `]`. Each site goes in `sites`, once, when `keep` is set.
    function addresses(space, keep,    s, more) {
      do {
        more = all[at] ~ /,$/
        s = value(space "\"", more ? "\"," : "\"")
        if (s == "<all_urls>") s = "every site you visit"
        else {
          if (s !~ /^(\*|https?):\/\/[A-Za-z0-9.*:-]+\/[^ ]*$/) bad()
          sub(/^[^:]*:\/\//, "", s); sub(/\/.*/, "", s)
          if (s == "*") s = "every site you visit"
        }
        if (keep && !seen[s]++) sites[++count] = s
      } while (more)
    }
    { all[++n] = $0 }
    END {
      if (failed) exit 1
      at = 1
      line("{"); line("  \"manifest_version\": 3,")
      name = value("  \"name\": \"", "\","); version = value("  \"version\": \"", "\","); about = value("  \"description\": \"", "\",")
      if (name == "" || version !~ /^[0-9]+(\.[0-9]+)*$/) bad()
      line("  \"icons\": {"); line("    \"128\": \"icon.png\""); line("  },")
      if (all[at] == "  \"permissions\": [],") at++
      else {
        # blood-ext 0.1 had no button yet.
        button = all[at] == "  \"action\": {"
        if (button) {
          line("  \"action\": {"); line("    \"default_icon\": \"icon.png\""); line("  },")
          line("  \"background\": {"); line("    \"service_worker\": \"button.js\""); line("  },")
        }
        line("  \"permissions\": ["); line("    \"storage\""); line("  ],")
      }
      line("  \"content_scripts\": ["); line("    {"); line("      \"matches\": ["); addresses("        ", 1); line("      ],")
      line("      \"css\": ["); line("        \"hide.css\""); line("      ],")
      line("      \"js\": ["); line("        \"page.js\""); line("      ],")
      line("      \"run_at\": \"document_start\""); line("    }"); line("  ],")
      line("  \"content_security_policy\": {")
      line("    \"extension_pages\": \"script-src '"'self' 'wasm-unsafe-eval'; object-src 'self'"'\""); line("  },")
      line("  \"web_accessible_resources\": ["); line("    {"); line("      \"resources\": [")
      line("        \"engine.html\","); line("        \"blood-dom.js\","); 
      if (button) {
        line("        \"style.css\","); line("        \"icon.png\","); font = "^        \"[A-Za-z0-9_-]+\\.woff2\",?$"
        more = all[at] ~ /,$/; line("        \"icon-off.png\"" (more ? "," : ""))
        while (more) { more = all[at] ~ /,$/; if (all[at++] !~ font) bad() }
      } else line("        \"style.css\"")
      line("      ],")
      line("      \"matches\": ["); addresses("        ", 0); line("      ]"); line("    }"); line("  ]"); line("}")
      if (at != n + 1) bad()
      gsub(/\\"/, "\"", name); gsub(/\\"/, "\"", about)
      print name; print version; print about
      for (k = 1; k <= count; k++) print sites[k]
    }' "$1"
}

ask() {
  [ "$yes" = no ] || return 0
  if ! (: </dev/tty) 2>/dev/null; then stop "
I can't ask you here. If that's fine with you, run it again with --yes."; fi
  printf '%s [y/N] ' "$1" >&2
  read -r answer </dev/tty || answer=
  case $answer in y | Y | yes | Yes | YES) ;; *) stop "Nothing was installed." ;; esac
}

# The way Chrome has on Linux: a signed file, and a note about it in the browser's list.
install_in_browsers() {
  program=$(printf '%s\n' "$found" | head -n 1 | cut -d'|' -f2)
  set -- --headless=new --no-message-box "--user-data-dir=$work/profile" "--pack-extension=$work/files"
  # The same key every time: it's what makes an update an update, with your settings kept.
  [ ! -f "$MINE/$id_name/key.pem" ] || set -- "$@" "--pack-extension-key=$MINE/$id_name/key.pem"
  timeout 60 "$program" "$@" >"$work/packing" 2>&1 || true
  [ -f "$work/files.crx" ] || stop "$program couldn't pack it. Nothing was installed. It said:
$(tail -n 3 "$work/packing")"
  # The browser wrote the extension's id in the file, after these bytes. Its letters go from a to p.
  id=$(od -An -v -tx1 -N 2048 "$work/files.crx" | tr -d ' \n' | sed -n 's/.*82f104120a10\([0-9a-f]\{32\}\).*/\1/p' | tr '0-9a-f' 'a-p')
  [ -n "$id" ] || stop "Couldn't read the extension's id. Nothing was installed."
  printf '{ "external_crx": "%s", "external_version": "%s" }\n' "$SHARED/$id_name.crx" "$version" >"$work/note"

  [ -n "$SYSTEM" ] || say "
Your password, to add it to the browser's own folder. It's for everyone who uses this computer."
  lists=$(printf '%s\n' "$found" | cut -d'|' -f1)
  # shellcheck disable=SC2016,SC2086
  as_root sh -euc '
    umask 022
    crx=$1 note=$2 shared=$3 name=$4 id=$5; shift 5
    mkdir -p "$shared"; cp "$crx" "$shared/$name.crx"; chmod 644 "$shared/$name.crx"
    for list; do mkdir -p "$list"; cp "$note" "$list/$id.json"; chmod 644 "$list/$id.json"; done
  ' sh "$work/files.crx" "$work/note" "$SHARED" "$id_name" "$id" $lists || stop "Nothing was installed."

  if [ -f "$work/files.pem" ]; then (umask 077; cp "$work/files.pem" "$MINE/$id_name/key.pem"); fi
  remember "$id"
  # It only looks for new extensions when it starts, and one web app's window is enough to keep it going.
  if pgrep -u "$(id -u)" -x 'chrome|chromium' >/dev/null 2>&1; then
    say "
Installed, but your browser is still open, and it only sees new extensions when it starts.
Close all of it, web apps too, with this. Then open it again:

  pkill -x 'chrome|chromium'
"
  else
    say "
Installed. Open $names and it's there."
  fi
  say "Not there? If you ever removed it from inside the browser, remove it here too and install it again."
}

# Everywhere else: a folder, and the two clicks Chrome keeps for you.
install_as_folder() {
  folder="$HOME/chrome-extensions/$id_name"
  old=$(known "$id_name" 4)
  [ ! -e "$folder" ] || [ "$old" = "$folder" ] || stop "There's already something in $folder. Move it and try again."
  mkdir -p "$HOME/chrome-extensions"
  rm -rf "$folder"
  cp -R "$work/files" "$folder"
  remember "$folder"
  if [ "$old" = "$folder" ]; then
    say "
Updated. In chrome://extensions, click the round arrow on $name."
    return
  fi
  say "
It's in $folder. Your browser wants you to do the rest, once:
  1. Open chrome://extensions and turn on Developer mode, at the top right.
  2. Click Load unpacked and pick that folder."
  [ "$(uname)" != Darwin ] || open -a "Google Chrome" chrome://extensions 2>/dev/null || true
}

remember() { printf '%s\n' "$name" "$version" "$from" "$1" >"$MINE/$id_name/about"; }

install_it() {
  [ "$(id -u)" != 0 ] || stop "Run this as yourself, not as root. It asks for your password when it needs it."
  command -v curl >/dev/null || stop "This needs curl."
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  trap 'exit 1' HUP INT TERM
  zip="$work/extension.zip"
  fetch "$1"
  mkdir "$work/files"
  if command -v unzip >/dev/null; then unzip -q "$zip" -d "$work/files" >/dev/null 2>&1
  elif command -v bsdtar >/dev/null; then bsdtar -xf "$zip" -C "$work/files" 2>/dev/null
  elif command -v python3 >/dev/null; then python3 -I -m zipfile -e "$zip" "$work/files" 2>/dev/null
  else stop "This needs unzip."
  fi || stop "That .zip is broken."
  # A link could point at a private file of yours, which would then go inside the extension.
  if [ -n "$(find "$work/files" ! -type f ! -type d)" ] || ! read_manifest "$work/files/manifest.json" >"$work/about" 2>/dev/null; then
    stop "That isn't an extension made with blood-ext pack, or a newer blood-ext made it. Nothing was installed."
  fi
  name=$(sed -n 1p "$work/about"); version=$(sed -n 2p "$work/about")
  id_name=$(short "$name")
  [ -n "$id_name" ] || id_name=extension-$(printf '%s' "$name" | cksum | cut -d' ' -f1)

  found=$(browsers)
  names=$(printf '%s\n' "$found" | cut -d'|' -f3 | awk 'NR > 1 { printf " and " } { printf "%s", $0 }')
  say "
$name $version, from $from
$(sed -n 3p "$work/about")

It can read and change what you see on:
$(sed -n '4,$p' "$work/about" | sed 's/^/  - /')"
  [ -z "$(known "$id_name" 2)" ] || say "
It replaces $(known "$id_name" 1) $(known "$id_name" 2), from $(known "$id_name" 3)"
  say ""
  ask "Install it${names:+ in $names}?"
  mkdir -p "$MINE/$id_name"
  if [ -n "$found" ]; then install_in_browsers; else install_as_folder; fi
  if [ -n "${BLOOD_EXT_HOME:-}" ]; then say "To remove it: blood-ext remove $id_name"
  else say "To remove it: curl -fsSL $SCRIPT | sh -s -- remove $id_name"; fi
}

remove_it() {
  id_name=$(short "$1")
  if [ -z "$id_name" ] || [ ! -f "$MINE/$id_name/about" ]; then
    say "\`$1\` isn't installed."
    for it in "$MINE"/*/about; do [ ! -f "$it" ] || say "  - $(basename "$(dirname "$it")")"; done
    exit 1
  fi
  name=$(known "$id_name" 1); where=$(known "$id_name" 4)
  case $where in
    "$HOME/chrome-extensions/$id_name")
      rm -rf "$where"
      say "Removed. In chrome://extensions, click Remove on $name too." ;;
    *)
      printf '%s' "$where" | LC_ALL=C grep -Eqx '[a-p]{32}' || stop "I don't know where $name is. Look in $MINE/$id_name."
      as_root rm -f "$CHROME_LIST/$where.json" "$CHROMIUM_LIST/$where.json" "$SHARED/$id_name.crx" || stop "Nothing was removed."
      say "Removed $name. It goes away when you close every window of the browser and open it again." ;;
  esac
  rm -rf "${MINE:?}/$id_name"
}

main() {
  yes=no; what=''; which=''
  for word; do
    case $word in
      -y | --yes) yes=yes ;;
      -*) usage ;;
      *) if [ -z "$what" ]; then what=$word; elif [ -z "$which" ]; then which=$word; else usage; fi ;;
    esac
  done
  case $what in
    "") install_it "$BLOODNEWS" ;;
    install) [ -n "$which" ] || usage; install_it "$which" ;;
    remove) [ -n "$which" ] || usage; remove_it "$which" ;;
    *) usage ;;
  esac
}

# Last, so that half a download does nothing.
main "$@"
