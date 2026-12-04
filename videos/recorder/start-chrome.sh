#!/bin/zsh
# Starts a plain Google Chrome window with its own profile (.chrome) and a local debugging port, for the owner to
# sign in to Atlassian once. The recorder (lib.mjs) attaches to it. Close the window when the recordings are done.
cd "${0:A:h}"
mkdir -p .chrome
nohup "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --user-data-dir="$PWD/.chrome" --remote-debugging-port=9333 \
  --no-first-run --no-default-browser-check --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --disable-background-timer-throttling --hide-scrollbars --window-size=1320,860 \
  "https://one-atlas-varf.atlassian.net/jira/your-work" >/dev/null 2>&1 &
