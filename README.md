# Kōenji Station (WebXR VR Fork)

Walk through Tokyo’s Kōenji Station at sunset in 2026 or in the summer of 2126 — forked from [norio/tokyo-platform](https://github.com/norio/tokyo-platform) with Meta Quest 3 WebXR VR support.

[Play the demo (2D / WebXR VR)](https://shogo0x2e.github.io/tokyo-platform/) · [Start in 2126](https://shogo0x2e.github.io/tokyo-platform/?year=2126)

## WebXR VR (Meta Quest 3)

Open the demo URL in **Meta Horizon Browser** and tap **Enter VR (`VR で歩く`)**.

- **Left thumbstick**: Walk along the platform (with collision & footstep/puddle audio; hold grip to walk faster)
- **Right thumbstick (left/right)**: 30° comfort snap-turn
- **A / X button** (or bare-hand pinch): Switch between **2026** and **2126**
- **B / Y button**: Reset to starting position
- **FPS button**: Toggle the performance HUD without a keyboard

> [!NOTE]
> This project renders with Three.js `WebGPURenderer` + TSL. WebGPU WebXR requires browser `XRGPUBinding` support; if Meta Horizon Browser reports it unavailable, enable WebGPU/WebXR flags in `chrome://flags`. During VR presentation, the monoscopic post-processing passes are bypassed for direct stereo rendering with reversed-depth projection fixups.

## Desktop Controls

Click to start. Use **WASD** to move, the **mouse** to look around, and **T** to switch years.

In 2126, press **F** to switch all water reflections between SSR and planar.

## Local Development

Run locally with Node.js 24 and a WebGPU-capable browser:

```sh
npm ci
npm run dev
```

[MIT License](LICENSE) · [CC0 asset credits](CREDITS.md) · Upstream: [norio/tokyo-platform](https://github.com/norio/tokyo-platform)
