# Sprite Sheet Inspector (`sprite-sheet-inspector`)

A free, **100% offline Chrome Side Panel extension** for slicing sprite sheets, checking **foot-baseline animation jitter**, unpacking animated GIFs locally, and exporting **transparent GIF**, **numbered PNG frames (`.zip`)**, **Friday Night Funkin' / HaxeFlixel Sparrow XML**, **TexturePacker / Aseprite Atlas JSON**, and **Godot 4 `SpriteFrames` (`.tres`)**—with **zero server uploads, zero login, zero analytics, and zero website host permissions**.

- **Chrome Web Store:** [Install SpriteAI.io Sprite Sheet Inspector](https://chromewebstore.google.com/detail/hhcfpjadcakdminnbaaddcnbbaeildjp)
- **Browser tools (no extension needed):** [Sprite Sheet Slicer](https://spriteai.io/sprite-sheet-slicer) · [GIF to Sprite Sheet](https://spriteai.io/gif-to-sprite) · [Video to Sprite Sheet](https://spriteai.io/video-to-sprite-sheet) · [Pixel Art Editor](https://spriteai.io/pixel-editor)

Maintained by **[SpriteAI.io](https://spriteai.io)**.

---

## Check a walk cycle frame by frame

![Pixel Wren in Sprite Sheet Inspector with the baseline guide and eight frame thumbnails](assets/demo/pixel-wren-inspector.gif)

Open **Pixel strip** or load the [original 384 × 48 PNG](assets/demo/pixel-wren-walk.png).
Pause the loop, enable **Baseline** and use the arrow keys to step through
eight 48 × 48 cells. On [frame 1](assets/demo/pixel-wren-baseline.jpg) the lowest
visible pixel is one pixel above the guide at y = 47. Step to frame 2 to see it
meet the guide. Check the pose before deciding whether to adjust a frame.

[Pixel Wren by SpriteAI.io](https://spriteai.io/free-sprite-sheets) is available
under [CC0 1.0 Public Domain (zero attribution)](src/samples/LICENSE.txt).
The PNG is unchanged. The recording and screenshot show it in the Inspector.

---

## Problems This Extension Solves Offline

| Developer Pain Point | How Sprite Sheet Inspector Handles It Locally |
| --- | --- |
| **Attack / walk animation foot jitter** | Built-in **Baseline guide** flags every frame whose feet drift vertically up or down; click any bad frame to drop it from the loop before exporting |
| **Friday Night Funkin' (FNF) Sparrow XML slicing & export** | Reads and exports **Sparrow XML** (including trimmed and rotated subtextures) with instant animation playback |
| **Unpacking GIFs or uneven sprite atlases without uploading** | Drag, paste (`Ctrl/⌘+V`), or right-click PNG, WebP, JPG, animated GIF/WebP, TexturePacker JSON, Aseprite JSON (`frameTags`), or Sparrow XML—100% on-device |
| **Quick RPG Maker & multi-direction QA** | One-click presets for 4-direction, 8-direction, pixel strips, and `32×32` / `48×48` RPG Maker grids with crisp 1×/2×/4× nearest-neighbor zoom |
| **Checking white halos / fringes** | Switch instantly between checkerboard, dark, light, and magenta preview backgrounds |

---

## Offline Export Formats

Every export respects your live loop edits (dropped frames, Reverse, and Ping-Pong):

- **Transparent looping GIF**
- **Numbered PNG frames (`.zip`)**
- **Godot 4 `SpriteFrames` (`.tres`)**
- **Sparrow XML** (Friday Night Funkin' / HaxeFlixel)
- **Atlas JSON** (TexturePacker / Phaser, with Aseprite-style animation ranges in `meta.frameTags`)
- **Full sprite sheet as PNG**

---

## Privacy & Minimal Permissions

| Permission | Purpose | Uploads / Tracking |
| --- | --- | --- |
| `sidePanel` | Displays the inspector inside Chrome's native side panel | None |
| `contextMenus` | Adds one image right-click entry: *"Inspect Sprite Sheet (SpriteAI.io)"* | None |
| `storage` | Passes the clicked image URL in session memory and saves local UI preferences (FPS, zoom, grid) | None |
| `host_permissions` | **Not requested** (no `<all_urls>`, no `activeTab`, no content scripts) | None |

If a website blocks cross-origin pixel reads (CORS), the panel shows one-step paste (`Ctrl/⌘+V`) or drag-and-drop instructions instead of requesting intrusive host permissions.

---

## Build & Load Unpacked Locally

Requires **Node.js 20+**.

```bash
# Run unit tests & package integrity checks
npm test
npm run check
```

1. Open `chrome://extensions/` and enable **Developer mode**.
2. Click **Load unpacked** and choose the `src/` directory in this repository.
3. Click the **SpriteAI.io** toolbar icon and click **"Try a sample"** (includes pixel strip, FNF Sparrow XML atlas, and loose sprites).

---

## FAQ

**How do I check why my 6-frame attack animation jitters vertically before importing into Godot or Unity?**  
Drop the sheet into the side panel, toggle the **Baseline** guide on, step frame-by-frame with `←` and `→`, spot frames shifted up/down relative to the baseline, exclude broken frames, and export clean PNG frames or `.tres`.

**Can I convert an animated GIF or local MP4 clip to a sprite sheet without uploading it to any server?**  
Yes—drop an animated GIF directly into this extension, or use our free local browser tools at [spriteai.io/gif-to-sprite](https://spriteai.io/gif-to-sprite) and [spriteai.io/video-to-sprite-sheet](https://spriteai.io/video-to-sprite-sheet). Both process frames locally in your browser.

**Does this extension generate AI sprites?**  
No. This extension is strictly an offline inspector, slicer, and exporter. For web-based sprite generation and engine exports, see [spriteai.io](https://spriteai.io).

---

## Related Links

- [SpriteAI.io Browser Sprite Sheet Slicer](https://spriteai.io/sprite-sheet-slicer)
- [Pixel Art Grid Fixer (Remove Fake Checkerboards & Mixels)](https://github.com/spriteai-org/pixel-art-grid-fixer)
- [RPG Maker MZ/MV Sprite Sheet Spec, Templates & Validator](https://github.com/spriteai-org/rpg-maker-mz-sprite-sheet-spec)
- [SpriteAI Unity Importer (`.unitypackage`)](https://github.com/spriteai-org/spriteai-unity-importer)
- [Godot 4 Sprite Sheet Starter (+ CC0 Packs)](https://github.com/spriteai-org/godot-4-sprite-sheet-starter)

---

## License

The [sample sprites](src/samples/ATTRIBUTION.txt) come from SpriteAI.io starter packs released under CC0 1.0 Public Domain (zero attribution).

Extension source code is released under the [MIT License](LICENSE). Bundled fonts (`Geist`, `Geist Mono`, `Pixelify Sans`) retain their OFL licenses in `src/fonts/`, and `gifenc` retains its MIT license in `src/vendor/gifenc/LICENSE.md`.
