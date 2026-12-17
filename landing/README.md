# Hisaab AI

Extract the complete ZIP and open index.html in a browser. No build or installation is required.

For a local server on Windows, open a terminal in the folder containing index.html and run
```powershell
py -m http.server 8080 --bind 127.0.0.1
```
Then visit http://127.0.0.1:8080/ in your browser. On Linux or macOS replace py with python3.

## Edit the landing page

- index.html contains the sections and phone mockup.
- style.css contains responsive layouts and animations.
- app.js controls audience switching, business examples, the guided tour, plan builder and order demo.
- icons.js contains the Lucide icons. Keep it loaded before app.js.
- SVG illustrations, local fonts and third-party license files are included.

The prototype uses simulated messages, AI responses and payments. It has no backend, tracking or live WhatsApp or Paytm credentials. Reloading resets the demo.
