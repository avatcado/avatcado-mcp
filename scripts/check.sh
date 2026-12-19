#!/bin/sh
set -eu

destination=${1:?Provide a new output directory}
work=$(mktemp -d "${TMPDIR:-/tmp}/avatcado-mcp.XXXXXXXX")
mkdir "$destination" "$work/reviewed"
unset AVATCADO_API_KEY AVATCADO_WEBHOOK_SECRET AVATCADO_BASE_URL AVATCADO_MCP_WRITES AVATCADO_MCP_WEBHOOK_URL
export npm_config_audit=false npm_config_fund=false npm_config_ignore_scripts=true
revision=${AVATCADO_NODE_REVISION:-}

if [ -n "${AVATCADO_NODE_TARBALL:-}" ]; then
    [ -z "$revision" ] || { echo "Select one reviewed SDK source." >&2; exit 1; }
    cp "$AVATCADO_NODE_TARBALL" "$work/reviewed/client.tgz"
    node --input-type=module - "$work/reviewed/client.tgz" <<'NODE'
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const sha = createHash("sha256").update(readFileSync(process.argv[2])).digest("hex");
if (sha !== process.env.AVATCADO_NODE_SHA256) throw new Error("The client digest differs from the reviewed package.");
NODE
else
    [ -z "${AVATCADO_NODE_SHA256:-}" ] || { echo "Supply the reviewed local SDK." >&2; exit 1; }
    case "$revision" in
      *[!0-9a-f]*|'') echo "Set AVATCADO_NODE_REVISION to a reviewed commit." >&2; exit 1 ;;
    esac
    [ "${#revision}" = 40 ] || { echo "Expected a 40-digit commit." >&2; exit 1; }
    export GIT_TERMINAL_PROMPT=0
    git init --quiet "$work/client"
    git -C "$work/client" -c credential.helper= -c core.hooksPath=/dev/null fetch --quiet --depth=1 --no-tags \
      https://github.com/avatcado/avatcado-node.git "$revision"
    [ "$(git -C "$work/client" rev-parse --verify 'FETCH_HEAD^{commit}')" = "$revision" ] || exit 1
    git -C "$work/client" -c core.hooksPath=/dev/null checkout --quiet --detach "$revision"
    (
        cd "$work/client"
        npm ci --ignore-scripts
        node_modules/.bin/tsup
        npm pack --ignore-scripts --pack-destination "$work/reviewed"
        mv "$work/reviewed"/avatcado-node-*.tgz "$work/reviewed/client.tgz"
    )
fi

node scripts/package.mjs "$work" "$destination"
