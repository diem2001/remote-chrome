# Serves pages/<first label of Host>/ on port 80, e.g. http://shop.example/ -> shop/
import http.server, os, functools
ROOT = os.path.dirname(os.path.abspath(__file__))
class H(http.server.SimpleHTTPRequestHandler):
    def translate_path(self, path):
        sub = (self.headers.get("Host") or "").split(".")[0].split(":")[0]
        base = os.path.join(ROOT, sub) if sub and os.path.isdir(os.path.join(ROOT, sub)) else ROOT
        return http.server.SimpleHTTPRequestHandler.translate_path(self, path).replace(os.getcwd(), base, 1)
    def log_message(self, *a): pass
os.chdir(ROOT)
http.server.ThreadingHTTPServer(("127.0.0.1", 80), H).serve_forever()
