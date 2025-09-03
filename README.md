# Image Distortion Effect

A Three.js-based image distortion effect inspired by Supersolid's implementation. This creates a fluid-like distortion that follows your mouse cursor with chromatic aberration and motion blur effects.

## Features

- **Real-time mouse tracking** with smooth interpolation
- **Chromatic aberration** (RGB channel separation)
- **Motion blur** for fluid movement
- **Touch support** for mobile devices
- **Interactive controls** to adjust parameters
- **Responsive design** that works on all screen sizes

## Files

- `index.html` - Main HTML file with canvas and controls
- `app.js` - Three.js application with shaders and effects
- `Prueba.avif` - Your test image
- `package.json` - Project configuration

## How to Run

### Option 1: Python Server (Recommended)
```bash
# Start the local server
python3 -m http.server 8000

# Or use the npm script
npm start
```

Then open: `http://localhost:8000`

### Option 2: Live Server (VS Code)
If you have VS Code with Live Server extension:
1. Right-click on `index.html`
2. Select "Open with Live Server"

### Option 3: Any HTTP Server
You can use any local HTTP server like:
- `npx serve .`
- `npx live-server`
- `php -S localhost:8000`

## Controls

Use the sliders at the bottom left to adjust:

- **Distortion Strength**: How much the image distorts (0-0.2)
- **Chromatic Aberration**: RGB channel separation amount (0-0.02)
- **Mouse Radius**: Size of the distortion area around cursor (0.1-0.5)

## How It Works

1. **Flowmap System**: Creates a velocity field based on mouse movement
2. **Shader Pipeline**: 
   - Flowmap shader generates distortion vectors
   - Main shader applies distortion to the image
3. **Chromatic Aberration**: Separates RGB channels for color splitting
4. **Motion Blur**: Blends frames for smooth movement
5. **Render Targets**: Uses multiple render targets for the effect pipeline

## Customization

### Change the Image
Replace `Prueba.avif` with your own image and update the `src` in `index.html`.

### Adjust Default Parameters
Modify the `config` object in `app.js`:

```javascript
const config = {
    falloff: 0.18,           // Mouse influence radius
    alpha: 0.97,             // Flow strength
    dissipation: 0.965,      // How fast distortion fades
    distortionStrength: 0.08, // Main distortion amount
    chromaticAberration: 0.004, // RGB separation
    // ... more parameters
};
```

### Add More Controls
Add new sliders to the HTML and corresponding event listeners in `setupControls()`.

## Performance Tips

- The effect is optimized for 60fps
- Uses efficient render targets and shader optimizations
- Automatically adjusts quality based on device capabilities
- Motion blur is only applied when needed

## Browser Support

- Modern browsers with WebGL support
- Chrome, Firefox, Safari, Edge
- Mobile browsers with WebGL support

## Credits

Based on the implementation from [Supersolid Agency](https://www.supersolid.agency/).
