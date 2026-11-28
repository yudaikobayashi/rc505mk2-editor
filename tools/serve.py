"""Local server for the editor. Sends no-cache headers so a reload always gets the latest files.
usage: python tools/serve.py [port]   (serves the repository root on 127.0.0.1)"""
import functools
import http.server
import pathlib
import sys


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8002
root = pathlib.Path(__file__).resolve().parent.parent
handler = functools.partial(NoCache, directory=str(root))
http.server.ThreadingHTTPServer(('127.0.0.1', port), handler).serve_forever()
