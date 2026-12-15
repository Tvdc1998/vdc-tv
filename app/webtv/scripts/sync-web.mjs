/*
  Copies the built Tizen web app (app/tizen/dist) into the WebView assets of the
  WebTV module and patches index.html for Android WebView:

  - removes the Tizen-only $WEBAPIS script (it does not exist here)
  - adds the viewport scale shim that fits the 1920x1080 layout to the screen
  - the shim uses CSS `zoom`, not `transform`: a <video> inside a transformed
    ancestor renders as a black rectangle in Android WebView
*/
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const source = path.join(repoRoot, 'app', 'tizen', 'dist');
const target = path.join(repoRoot, 'app', 'webtv', 'src', 'main', 'assets', 'web');

const SHIM = `    <style>
      html,
      body {
        width: 100%;
        height: 100%;
        margin: 0;
        overflow: hidden;
      }
      html[data-webtv-scaled='1'] #app,
      html[data-webtv-scaled='1'] #portal {
        width: 1920px;
        height: 1080px;
        /* zoom scales layout; transform would make the video layer render black */
        zoom: var(--webtv-scale, 1);
      }
      html[data-webtv-scaled='1'] #portal {
        position: fixed;
        top: 0;
        left: 0;
      }
    </style>
    <script>
      (function () {
        var TARGET_W = 1920;
        var TARGET_H = 1080;
        var MIN_SCALE = 0.2;
        var MAX_SCALE = 1;

        function updateViewportScale() {
          var vw = window.innerWidth || document.documentElement.clientWidth || TARGET_W;
          var vh = window.innerHeight || document.documentElement.clientHeight || TARGET_H;
          var root = document.documentElement;
          if (vw < TARGET_W - 10 || vh < TARGET_H - 10) {
            var scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.min(vw / TARGET_W, vh / TARGET_H)));
            root.dataset.webtvScaled = '1';
            root.style.setProperty('--webtv-scale', scale.toFixed(4));
          } else {
            delete root.dataset.webtvScaled;
            root.style.removeProperty('--webtv-scale');
          }
        }

        updateViewportScale();
        window.addEventListener('resize', updateViewportScale);
        window.addEventListener('orientationchange', updateViewportScale);
        document.addEventListener('DOMContentLoaded', updateViewportScale);
      })();
    </script>
`;

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });

const indexPath = path.join(target, 'index.html');
let html = await readFile(indexPath, 'utf8');

html = html.replace(/\s*<script src="\$WEBAPIS\/webapis\/webapis\.js"><\/script>/, '');
html = html.replace(
  /<meta name="viewport" content="[^"]*" \/>/,
  '<meta name="viewport" content="width=1920, user-scalable=no" />',
);
html = html.replace('  </head>', `${SHIM}  </head>`);

await writeFile(indexPath, html);
console.log('[webtv] web assets synced and index.html patched');
