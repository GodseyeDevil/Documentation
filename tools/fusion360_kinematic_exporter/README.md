# Fusion 360 Kinematic Exporter for FORGE

Export any Fusion 360 joint-driven assembly directly into static STL meshes + `motion.json` transform matrices, ready for interactive scroll/zoom playback in Three.js.

---

## 1. Install the Script in Fusion 360
1. Open **Autodesk Fusion**.
2. Go to **Utilities** $\rightarrow$ **Add-Ins** $\rightarrow$ **Scripts and Add-Ins** (or press `Shift + S`).
3. Under the **Scripts** tab, click the green **`+`** icon (**Create / Add Script from device**).
4. Select this folder:
   `d:\doc\Documentation\tools\fusion360_kinematic_exporter`
5. Select `fusion360_kinematic_exporter` in the list and click **Run**.

---

## 2. Export Your Mechanism
1. Make sure your assembly has at least one driving **Revolute**, **Cylindrical**, or **Slider** joint linking your mechanism (for example, the crank/ring joint of your Hoberman Pookkalam, Hexagon, or 0-Drive input carrier).
2. Run the script and fill in the prompts:
   * **Joint name:** Pick the driving joint from the listed names.
   * **Start & End values:** Angle in degrees (for Revolute/Cylindrical) or distance in `mm` (for Slider).
   * **Frame count:** `60` frames works great for smooth browser interpolation.
   * **Output folder:** Choose a media folder inside your documentation project (for example, `d:\doc\Documentation\hobberman\media\pookkalam_3d`).
3. The script automatically:
   * Resets the joint to the start pose,
   * Exports each visible leaf body as a binary `.stl` inside `meshes/`,
   * Calibrates the STL unit scale automatically from Fusion's bounding box,
   * Captures each body's Fusion appearance RGB color,
   * Steps through every frame and records each occurrence's exact 4×4 `transform2` matrix into `motion.json`,
   * Restores your joint back to its original angle.

---

## 3. Embed in Any Website Page
Add a container `<div>` to your HTML page and mount [kinematic-viewer.js](kinematic-viewer.js):

```html
<div id="mechanism-viewer" style="width: 100%; height: 520px; border-radius: 14px; border: 1px solid var(--border-subtle); background: var(--bg-surface);"></div>

<script type="importmap">
  {
    "imports": {
      "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
      "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/"
    }
  }
</script>
<script type="module">
  import { mountKinematicViewer } from '../tools/fusion360_kinematic_exporter/kinematic-viewer.js';

  mountKinematicViewer(document.getElementById('mechanism-viewer'), {
    motionUrl: './media/pookkalam_3d/motion.json',
    basePath: './media/pookkalam_3d/'
  });
</script>
```

> **Note:** Because browsers block `fetch()` of local JSON/STL files over `file://`, preview pages with a local server (such as VS Code **Live Server**, which is already configured in `.vscode/extensions.json`) or on GitHub Pages.

### Controls
* **Scroll / Mouse Wheel:** Expands and collapses the mechanism links smoothly.
* **Drag:** Orbits around the 3D assembly.
* **Double-Click:** Toggles between fully collapsed (`0`) and fully expanded (`1`).
