#!/usr/bin/env python3
"""Registers a GitHub App from a manifest and prints the registration code.

GitHub's manifest flow needs a browser: a page posts the manifest to GitHub, the user
confirms, and GitHub redirects back with a one-time code. This serves that page and
catches that redirect on 127.0.0.1, then prints the code on stdout and exits. Everything
meant for the user goes to stderr. bot-setup exchanges the code for the App's ID and key.

Standard library only, and it runs on Python 3.9, which is what macOS ships.
"""

import argparse
import html
import json
import os
import re
import secrets
import sys
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, quote, urlparse

PERMISSIONS = {
    "contents": "write",
    "pull_requests": "write",
    "issues": "write",
    "workflows": "write",
    "checks": "read",
    "statuses": "read",
    "actions": "read",
}

PAGE = """<!doctype html>
<meta charset="utf-8">
<title>Register the GitHub App</title>
<body style="font: 16px system-ui; max-width: 36em; margin: 4em auto">
<h1>Register {name}</h1>
<p>GitHub will show the App's name and permissions and ask you to confirm.</p>
<form method="post" action="{action}">
<input type="hidden" name="manifest" value="{manifest}">
<button type="submit" style="font: inherit; padding: .5em 1em">Continue on GitHub</button>
</form>
<script>document.forms[0].submit()</script>
</body>
"""

DONE = """<!doctype html>
<meta charset="utf-8">
<title>Registered</title>
<body style="font: 16px system-ui; max-width: 36em; margin: 4em auto">
<h1>The App is registered</h1>
<p>You can close this tab and return to your agent session.</p>
</body>
"""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--name", required=True)
    parser.add_argument("--homepage", required=True)
    parser.add_argument("--org", default="")
    parser.add_argument("--timeout", type=int, default=600)
    args = parser.parse_args()

    state = secrets.token_urlsafe(16)
    result = {}

    class Handler(BaseHTTPRequestHandler):
        # A connection that sends nothing must not hold the server past its deadline.
        timeout = 2

        def log_message(self, *_):
            pass

        def respond(self, status, body):
            data = body.encode()
            self.send_response(status)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            port = self.server.server_address[1]
            # The page carries the state, so it is served only to a browser that asked
            # for this address. A page on another site that resolves its own name to
            # 127.0.0.1 sends that name here.
            if self.headers.get("Host", "") not in ("127.0.0.1:%d" % port, "localhost:%d" % port):
                self.respond(403, "This server only answers on 127.0.0.1.")
                return
            url = urlparse(self.path)
            if url.path == "/":
                base = "http://127.0.0.1:%d" % port
                manifest = {
                    "name": args.name,
                    "url": args.homepage,
                    "description": "Opens pull requests on behalf of an AI coding agent, "
                    "so that the repository owner can review and approve them.",
                    "public": False,
                    # The App receives no webhooks. GitHub still wants a URL here.
                    "hook_attributes": {"url": args.homepage, "active": False},
                    "redirect_url": base + "/callback",
                    "default_permissions": PERMISSIONS,
                    "default_events": [],
                }
                if args.org:
                    target = "https://github.com/organizations/%s/settings/apps/new" % quote(args.org)
                else:
                    target = "https://github.com/settings/apps/new"
                self.respond(
                    200,
                    PAGE.format(
                        name=html.escape(args.name),
                        action=html.escape(target + "?state=" + state),
                        manifest=html.escape(json.dumps(manifest), quote=True),
                    ),
                )
            elif url.path == "/callback":
                query = parse_qs(url.query)
                code = query.get("code", [""])[0]
                same_state = secrets.compare_digest(query.get("state", [""])[0], state)
                # The code goes into a URL next, so only the form GitHub sends is taken.
                if not same_state or not re.fullmatch(r"[A-Za-z0-9_-]{1,200}", code):
                    self.respond(400, "This request didn't come from the registration that was started.")
                    return
                result["code"] = code
                self.respond(200, DONE)
            else:
                self.respond(404, "Not found")

    server = HTTPServer(("127.0.0.1", 0), Handler)
    server.timeout = 1
    url = "http://127.0.0.1:%d/" % server.server_address[1]
    print("Open %s in your browser to register the App." % url, file=sys.stderr, flush=True)
    if not os.environ.get("DTK_NO_BROWSER"):
        webbrowser.open(url)

    deadline = time.time() + args.timeout
    while "code" not in result:
        if time.time() > deadline:
            print("Gave up waiting for GitHub after %d seconds." % args.timeout, file=sys.stderr)
            return 1
        server.handle_request()
    server.server_close()
    print(result["code"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
