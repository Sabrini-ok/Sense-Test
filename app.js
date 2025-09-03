// Image Distortion Effect - Based on Supersolid's implementation
// Adapted for local development with Prueba.avif

(function() {
    'use strict';

    // Configuration
    const config = {
        falloff: 0.25, // Mid-intensity mouse radius
        alpha: 0.97,
        dissipation: 0.965,
        distortionStrength: 0.2, // Maximum distortion
        chromaticAberration: 0.05, // Reduced to keep in frame
        chromaticSpread: 1.5, // Reduced spread to keep in frame
        velocityScale: 0.6,
        velocityDamping: 0.85,
        mouseRadius: 0.25, // Mid-intensity radius
        motionBlurStrength: 0.35,
        motionBlurDecay: 0.88,
        motionBlurThreshold: 0.5,
        filmGrainStrength: 0.15, // Film grain intensity
        // Particle system
        particleCount: 50,
        particleSpeed: 0.3,
        particleSize: 0.002,
        particleOpacity: 0.4,
        // Neon color scheme
        redColor: new THREE.Color(1.0, 0.0, 0.5), // Neon pink
        greenColor: new THREE.Color(0.5, 1.0, 0.0), // Neon green
        blueColor: new THREE.Color(0.0, 0.5, 1.0) // Neon blue
    };

    // Render target options (global scope)
    const renderTargetOptions = {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType, // Simplified for better compatibility
        colorSpace: THREE.SRGBColorSpace,
        generateMipmaps: false
    };

    // Get DOM elements
    const container = document.querySelector('[data-webgl-container]');
    const canvas = container.querySelector('.distortion-canvas');
    const video = document.getElementById('distorted-video');
    const image = document.getElementById('distorted-image');

    if (!container || !canvas || !video || !image) {
        console.error('Required elements not found');
        return;
    }

    // Three.js setup
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const renderer = new THREE.WebGLRenderer({
        canvas: canvas,
        alpha: true,
        antialias: false,
        preserveDrawingBuffer: false,
        dither: true
    });

    renderer.setClearColor(0, 0);

    // Mouse tracking
    const mouse = {
        current: new THREE.Vector2(-1, -1),
        target: new THREE.Vector2(-1, -1),
        velocity: new THREE.Vector2(0, 0),
        lastPosition: new THREE.Vector2(-1, -1),
        smoothVelocity: new THREE.Vector2(0, 0)
    };

    // Shader materials and render targets
    let flowmapMaterial, distortionMaterial;
    let flowmapTargetA, flowmapTargetB;
    let distortionTargetA, distortionTargetB;
    let imageTexture;
    let isInitialized = false;
    let isFirstFrame = true;
    let mesh;
    let particleSystem;

    // Particle shader
    const particleVertexShader = `
        attribute float size;
        attribute float opacity;
        attribute float speed;
        
        varying float vOpacity;
        varying float vSpeed;
        
        uniform float uTime;
        
        void main() {
            vOpacity = opacity;
            vSpeed = speed;
            
            // Create gentle floating motion
            vec3 pos = position;
            pos.y += sin(uTime * speed * 0.5) * 0.1;
            pos.x += cos(uTime * speed * 0.3) * 0.05;
            
            // Wrap around screen edges
            if (pos.x < -1.0) pos.x = 1.0;
            if (pos.x > 1.0) pos.x = -1.0;
            if (pos.y < -1.0) pos.y = 1.0;
            if (pos.y > 1.0) pos.y = -1.0;
            
            vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
            gl_PointSize = size * (300.0 / -mvPosition.z);
            gl_Position = projectionMatrix * mvPosition;
        }
    `;

    const particleFragmentShader = `
        varying float vOpacity;
        varying float vSpeed;
        
        uniform float uTime;
        
        void main() {
            // Create soft circular particles
            vec2 center = gl_PointCoord - 0.5;
            float dist = length(center);
            float alpha = 1.0 - smoothstep(0.0, 0.5, dist);
            
            // Add subtle twinkling effect
            float twinkle = sin(uTime * vSpeed * 2.0) * 0.3 + 0.7;
            alpha *= twinkle * vOpacity;
            
            // Soft white particles with slight blue tint
            vec3 color = vec3(0.9, 0.95, 1.0);
            gl_FragColor = vec4(color, alpha);
        }
    `;
    const flowmapVertexShader = `
        varying vec2 vUv;
        
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `;

    const flowmapFragmentShader = `
        uniform vec2 uMouse;
        uniform vec2 uVelocity;
        uniform vec2 uResolution;
        uniform float uFalloff;
        uniform float uAlpha;
        uniform float uDissipation;
        uniform float uAspect;
        uniform sampler2D uTexture;
        
        varying vec2 vUv;
        
        void main() {
            vec2 uv = vUv;
            
            // Get previous flowmap state
            vec4 color = texture2D(uTexture, uv);
            
            // Apply dissipation (fading)
            color.rgb *= uDissipation;
            
            // Calculate mouse influence
            vec2 cursor = uMouse;
            
            // Correct for aspect ratio
            vec2 aspectUv = uv;
            aspectUv.x *= uAspect;
            cursor.x *= uAspect;
            
            float dist = distance(aspectUv, cursor);
            float influence = 1.0 - smoothstep(0.0, uFalloff, dist);
            
            vec2 velocityContribution = vec2(uVelocity.x, -uVelocity.y) * influence * uAlpha;
            color.rg += velocityContribution;
            
            // Store velocity magnitude in blue channel
            color.b = length(color.rg) * 2.0;
            
            gl_FragColor = color;
        }
    `;

    const distortionVertexShader = `
        uniform vec2 uImageScale;
        uniform vec2 uImageOffset;
        
        varying vec2 vUv;
        varying vec2 vImageUv;
        
        void main() {
            vUv = uv;
            
            // Pre-calculate image UV in vertex shader (huge performance gain)
            vec2 centeredUv = (uv - 0.5) / uImageScale + uImageOffset;
            vImageUv = centeredUv + 0.5;
            
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `;

    const distortionFragmentShader = `
        uniform sampler2D uLogo;
        uniform sampler2D uFlowmap;
        uniform sampler2D uPreviousFrame;
        uniform vec2 uImageScale;
        uniform vec2 uImageOffset;
        uniform float uDistortionStrength;
        uniform float uChromaticAberration;
        uniform float uChromaticSpread;
        uniform float uMotionBlurStrength;
        uniform float uMotionBlurDecay;
        uniform float uMotionBlurThreshold;
        uniform bool uIsFirstFrame;
        uniform vec3 uRedColor;
        uniform vec3 uGreenColor;
        uniform vec3 uBlueColor;
        uniform float uFilmGrainStrength;
        uniform float uTime;
        
        varying vec2 vUv;
        varying vec2 vImageUv; // Pre-calculated in vertex shader
        
        precision mediump float;
        
        // Film grain function
        float filmGrain(vec2 uv, float time) {
            return fract(sin(dot(uv + time, vec2(12.9898, 78.233))) * 43758.5453);
        }
        
        void main() {
            vec2 uv = vUv;
            
            // Single flowmap sample
            vec3 flow = texture2D(uFlowmap, uv).rgb;
            float flowMagnitude = length(flow.rg);
            
            // Base distorted UV
            vec2 distortedImageUv = vImageUv + flow.rg * uDistortionStrength;
            
            // Controlled chromatic aberration (keeps in frame)
            float aberration = flow.b * uChromaticAberration * 2.0; // Moderate amplification
            vec2 flowDir = flowMagnitude > 0.001 ? normalize(flow.rg) : vec2(0.0);
            
            // Smaller chromatic offsets to keep in frame
            vec2 redOffset = flowDir * aberration * uChromaticSpread * 0.8;
            vec2 blueOffset = -redOffset * 0.8;
            vec2 greenOffset = vec2(-flowDir.y, flowDir.x) * aberration * uChromaticSpread * 0.6;
            
            // Sample RGB channels separately with controlled offsets
            vec2 redUv = distortedImageUv + redOffset;
            vec2 greenUv = distortedImageUv + greenOffset;
            vec2 blueUv = distortedImageUv + blueOffset;
            
            // Extended bounds checking for all channels
            bool redInBounds = (redUv.x >= -0.1 && redUv.x <= 1.1 && redUv.y >= -0.1 && redUv.y <= 1.1);
            bool greenInBounds = (greenUv.x >= -0.1 && greenUv.x <= 1.1 && greenUv.y >= -0.1 && greenUv.y <= 1.1);
            bool blueInBounds = (blueUv.x >= -0.1 && blueUv.x <= 1.1 && blueUv.y >= -0.1 && blueUv.y <= 1.1);
            bool centerInBounds = (distortedImageUv.x >= 0.0 && distortedImageUv.x <= 1.0 && distortedImageUv.y >= 0.0 && distortedImageUv.y <= 1.0);
            
            // Sample channels with fallback to center sample
            vec4 centerSample = centerInBounds ? texture2D(uLogo, distortedImageUv) : vec4(0.0);
            
            float r = redInBounds ? texture2D(uLogo, redUv).r : centerSample.r;
            float g = greenInBounds ? texture2D(uLogo, greenUv).g : centerSample.g;
            float b = blueInBounds ? texture2D(uLogo, blueUv).b : centerSample.b;
            
            // Use center sample alpha or max of available alphas
            float alpha = centerSample.a;
            if (!centerInBounds) {
                alpha = 0.0;
                if (redInBounds) alpha = max(alpha, texture2D(uLogo, redUv).a);
                if (greenInBounds) alpha = max(alpha, texture2D(uLogo, greenUv).a);
                if (blueInBounds) alpha = max(alpha, texture2D(uLogo, blueUv).a);
            }
            
            // Early exit if no valid alpha
            if (alpha < 0.01) {
                gl_FragColor = vec4(0.0, 0.0, 0.0, 0.0);
                return;
            }
            
            // Apply controlled neon chromatic aberration colors
            vec3 color = vec3(r, g, b);
            
            // Moderate color mixing to avoid shadow effect
            float colorMix = flowMagnitude * 0.8;
            color = mix(color, color * uRedColor, colorMix * r * 0.5);
            color = mix(color, color * uGreenColor, colorMix * g * 0.5);
            color = mix(color, color * uBlueColor, colorMix * b * 0.5);
            
            // Subtle neon glow effect
            float glow = flowMagnitude * 0.3;
            color += color * glow;
            
            // Add film grain
            float grain = filmGrain(uv, uTime) * uFilmGrainStrength;
            color += grain;
            
            vec4 currentColor = vec4(color, alpha);
            
            // Fast motion blur (only if needed)
            if (!uIsFirstFrame && flowMagnitude > uMotionBlurThreshold) {
                vec4 previousColor = texture2D(uPreviousFrame, uv);
                float blurAmount = min(flowMagnitude * uMotionBlurStrength, 0.7);
                currentColor.rgb = mix(currentColor.rgb, previousColor.rgb, blurAmount * uMotionBlurDecay);
            }
            
            gl_FragColor = currentColor;
        }
    `;

                    // Initialize the effect
                function init() {
                    console.log('Initializing video distortion effect...');
                    
                    // Force video to play
                    video.play().catch(e => {
                        console.log('Auto-play failed, trying to play manually:', e);
                    });
                    
                    // Try video first
                    tryVideoTexture();
                }

                function tryVideoTexture() {
                    console.log('Attempting to use video texture...');
                    
                    // Create video texture
                    imageTexture = new THREE.VideoTexture(video);
                    imageTexture.minFilter = THREE.LinearFilter;
                    imageTexture.magFilter = THREE.LinearFilter;
                    imageTexture.wrapS = THREE.ClampToEdgeWrapping;
                    imageTexture.wrapT = THREE.ClampToEdgeWrapping;
                    imageTexture.format = THREE.RGBFormat;
                    imageTexture.generateMipmaps = false;

                    // Wait for video to be ready
                    if (video.readyState >= 2) {
                        console.log('Video already ready, proceeding...');
                        onVideoReady();
                    } else {
                        console.log('Waiting for video to load...');
                        video.addEventListener('loadeddata', onVideoReady);
                        video.addEventListener('error', (e) => {
                            console.error('Video loading error, falling back to image:', e);
                            tryImageTexture();
                        });
                        
                        // Timeout fallback
                        setTimeout(() => {
                            if (!isInitialized) {
                                console.log('Video loading timeout, falling back to image...');
                                tryImageTexture();
                            }
                        }, 5000);
                    }
                }

                function onVideoReady() {
                    console.log('Video ready! Video dimensions:', video.videoWidth, 'x', video.videoHeight);
                    onTextureReady();
                }

                function tryImageTexture() {
                    console.log('Falling back to image texture...');
                    
                    // Load image texture
                    const textureLoader = new THREE.TextureLoader();
                    textureLoader.crossOrigin = 'anonymous';
                    textureLoader.load(image.src, onImageLoaded, undefined, onImageError);
                }

                function onImageLoaded(texture) {
                    console.log('Image loaded successfully!');
                    imageTexture = texture;
                    imageTexture.minFilter = THREE.LinearFilter;
                    imageTexture.magFilter = THREE.LinearFilter;
                    imageTexture.wrapS = THREE.ClampToEdgeWrapping;
                    imageTexture.wrapT = THREE.ClampToEdgeWrapping;
                    
                    onTextureReady();
                }

                function onImageError(error) {
                    console.error('Failed to load image texture:', error);
                }

                function onTextureReady() {
                    // Create render targets
                    const flowmapSize = 256; // Increased for better quality
                    flowmapTargetA = new THREE.WebGLRenderTarget(flowmapSize, flowmapSize, renderTargetOptions);
                    flowmapTargetB = new THREE.WebGLRenderTarget(flowmapSize, flowmapSize, renderTargetOptions);

                    const distortionSize = Math.min(canvas.clientWidth, 1024); // Increased for better quality
                    distortionTargetA = new THREE.WebGLRenderTarget(distortionSize, distortionSize, renderTargetOptions);
                    distortionTargetB = new THREE.WebGLRenderTarget(distortionSize, distortionSize, renderTargetOptions);

                    // Create materials
                    createMaterials();
                    
                    // Create mesh
                    const geometry = new THREE.PlaneGeometry(2, 2);
                    mesh = new THREE.Mesh(geometry, flowmapMaterial);
                    scene.add(mesh);

                    // Create particle system
                    createParticleSystem();

                    // Setup event listeners
                    setupEventListeners();
                    
                    // Start rendering
                    isInitialized = true;
                    console.log('Effect initialized successfully!');
                    animate();
                }

                function createParticleSystem() {
                    const particleGeometry = new THREE.BufferGeometry();
                    const positions = [];
                    const sizes = [];
                    const opacities = [];
                    const speeds = [];

                    // Create random particles
                    for (let i = 0; i < config.particleCount; i++) {
                        positions.push(
                            (Math.random() - 0.5) * 2, // x
                            (Math.random() - 0.5) * 2, // y
                            (Math.random() - 0.5) * 0.1 // z (very shallow depth)
                        );
                        
                        // Responsive particle sizes
                        const responsiveSize = config.particleSize * (0.5 + Math.random() * 0.5);
                        const screenFactor = Math.min(canvas.clientWidth, canvas.clientHeight) / 1000;
                        sizes.push(responsiveSize * screenFactor);
                        
                        opacities.push(config.particleOpacity * (0.3 + Math.random() * 0.7));
                        speeds.push(config.particleSpeed * (0.5 + Math.random() * 0.5));
                    }

                    particleGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
                    particleGeometry.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
                    particleGeometry.setAttribute('opacity', new THREE.Float32BufferAttribute(opacities, 1));
                    particleGeometry.setAttribute('speed', new THREE.Float32BufferAttribute(speeds, 1));

                    const particleMaterial = new THREE.ShaderMaterial({
                        vertexShader: particleVertexShader,
                        fragmentShader: particleFragmentShader,
                        uniforms: {
                            uTime: { value: 0.0 }
                        },
                        transparent: true,
                        blending: THREE.AdditiveBlending,
                        depthWrite: false
                    });

                    particleSystem = new THREE.Points(particleGeometry, particleMaterial);
                    scene.add(particleSystem);
                }

    function createMaterials() {
        // Flowmap material
        flowmapMaterial = new THREE.ShaderMaterial({
            vertexShader: flowmapVertexShader,
            fragmentShader: flowmapFragmentShader,
            uniforms: {
                uMouse: { value: mouse.current.clone() },
                uVelocity: { value: mouse.velocity.clone() },
                uResolution: { value: new THREE.Vector2() },
                uFalloff: { value: config.falloff },
                uAlpha: { value: config.alpha },
                uDissipation: { value: config.dissipation },
                uAspect: { value: 1 },
                uTexture: { value: null }
            }
        });

        // Distortion material
        distortionMaterial = new THREE.ShaderMaterial({
            vertexShader: distortionVertexShader,
            fragmentShader: distortionFragmentShader,
            uniforms: {
                uLogo: { value: imageTexture },
                uFlowmap: { value: null },
                uPreviousFrame: { value: null },
                uImageScale: { value: new THREE.Vector2(1, 1) },
                uImageOffset: { value: new THREE.Vector2(0, 0) },
                uDistortionStrength: { value: config.distortionStrength },
                uChromaticAberration: { value: config.chromaticAberration },
                uChromaticSpread: { value: config.chromaticSpread },
                uMotionBlurStrength: { value: config.motionBlurStrength },
                uMotionBlurDecay: { value: config.motionBlurDecay },
                uMotionBlurThreshold: { value: config.motionBlurThreshold },
                uIsFirstFrame: { value: true },
                uRedColor: { value: config.redColor },
                uGreenColor: { value: config.greenColor },
                uBlueColor: { value: config.blueColor },
                uFilmGrainStrength: { value: config.filmGrainStrength },
                uTime: { value: 0.0 }
            },
            transparent: true
        });
    }

    // Throttle resize events
    let resizeTimeout;
    function throttledResize() {
        clearTimeout(resizeTimeout);
        resizeTimeout = setTimeout(() => {
            onResize();
        }, 100); // Wait 100ms after last resize event
    }

    function setupEventListeners() {
        canvas.addEventListener('mousemove', onMouseMove);
        canvas.addEventListener('mouseenter', onMouseEnter);
        canvas.addEventListener('mouseleave', onMouseLeave);
        canvas.addEventListener('touchstart', onTouchStart, { passive: true });
        canvas.addEventListener('touchmove', onTouchMove, { passive: true });
        canvas.addEventListener('touchend', onTouchEnd, { passive: true });
        window.addEventListener('resize', throttledResize);
        
        // Initial resize call
        setTimeout(() => {
            onResize();
        }, 100);
    }

    function getMousePosition(event) {
        const rect = canvas.getBoundingClientRect();
        return {
            x: (event.clientX - rect.left) / rect.width,
            y: 1 - (event.clientY - rect.top) / rect.height
        };
    }

    function onMouseMove(event) {
        const pos = getMousePosition(event);
        updateMousePosition(pos.x, pos.y);
    }

    function onMouseEnter(event) {
        const pos = getMousePosition(event);
        mouse.current.set(pos.x, pos.y);
        mouse.target.set(pos.x, pos.y);
        mouse.lastPosition.set(pos.x, pos.y);
    }

    function onMouseLeave() {
        mouse.target.set(-1, -1);
    }

    function onTouchStart(event) {
        if (event.touches.length > 0) {
            const touch = event.touches[0];
            const pos = getMousePosition(touch);
            mouse.current.set(pos.x, pos.y);
            mouse.target.set(pos.x, pos.y);
            mouse.lastPosition.set(pos.x, pos.y);
        }
    }

    function onTouchMove(event) {
        if (event.touches.length > 0) {
            const touch = event.touches[0];
            const pos = getMousePosition(touch);
            updateMousePosition(pos.x, pos.y);
        }
    }

    function onTouchEnd() {
        mouse.target.set(-1, -1);
    }

    function updateMousePosition(x, y) {
        mouse.target.set(x, y);
    }

    function updateMouse() {
        mouse.lastPosition.copy(mouse.current);
        mouse.current.lerp(mouse.target, 0.7);
        
        const deltaX = mouse.current.x - mouse.lastPosition.x;
        const deltaY = mouse.current.y - mouse.lastPosition.y;
        const delta = new THREE.Vector2(deltaX, deltaY);
        
        delta.multiplyScalar(80);
        mouse.velocity.lerp(delta, 0.6);
        mouse.smoothVelocity.lerp(mouse.velocity, 0.3);
        mouse.velocity.multiplyScalar(config.velocityDamping);
    }

        function onResize() {
        const { clientWidth, clientHeight } = canvas;
        
        // Skip if dimensions haven't changed
        if (canvas.width === clientWidth && canvas.height === clientHeight) {
            return;
        }
        
        console.log('Resizing to:', clientWidth, 'x', clientHeight);
        
        // Update renderer size
        renderer.setSize(clientWidth, clientHeight);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        
        // Update canvas size
        canvas.width = clientWidth;
        canvas.height = clientHeight;
        
        const aspect = clientWidth / clientHeight;
        
        // Update flowmap material
        if (flowmapMaterial) {
            flowmapMaterial.uniforms.uResolution.value.set(clientWidth, clientHeight);
            flowmapMaterial.uniforms.uAspect.value = aspect;
        }
        
        // Update distortion material
        if (distortionMaterial) {
            updateImageScale(clientWidth, clientHeight);
        }
        
        // Update render targets with new size (responsive quality)
        if (distortionTargetA && distortionTargetB) {
            // Adjust quality based on screen size
            let size;
            if (clientWidth >= 1920) {
                size = 1024; // High quality for large screens
            } else if (clientWidth >= 1024) {
                size = 768; // Medium quality for medium screens
            } else if (clientWidth >= 768) {
                size = 512; // Lower quality for tablets
            } else {
                size = 256; // Low quality for mobile
            }
            
            // Only recreate if the size actually changed
            const currentSize = distortionTargetA.width;
            if (currentSize !== size) {
                try {
                    // Dispose old targets
                    distortionTargetA.dispose();
                    distortionTargetB.dispose();
                    
                    // Create new targets
                    distortionTargetA = new THREE.WebGLRenderTarget(size, size, renderTargetOptions);
                    distortionTargetB = new THREE.WebGLRenderTarget(size, size, renderTargetOptions);
                    
                    console.log('Render targets recreated with size:', size);
                } catch (error) {
                    console.warn('Error recreating render targets:', error);
                }
            }
        }
        
        // Update particle system for responsive behavior
        if (particleSystem) {
            // Adjust particle count based on screen size
            const particleCount = Math.min(config.particleCount, Math.floor(clientWidth * clientHeight / 10000));
            updateParticleCount(particleCount);
        }
        
        console.log('Resize complete');
    }

    function updateParticleCount(count) {
        if (!particleSystem) return;
        
        const geometry = particleSystem.geometry;
        const currentCount = geometry.attributes.position.count;
        
        if (count !== currentCount) {
            // Recreate particle system with new count
            scene.remove(particleSystem);
            config.particleCount = count;
            createParticleSystem();
        }
    }

    function updateImageScale(width, height) {
        if (!imageTexture || !distortionMaterial) return;
        
        // Get image dimensions (works for both video and image)
        let imageWidth, imageHeight;
        
        if (imageTexture.image && imageTexture.image.videoWidth) {
            // Video texture
            imageWidth = imageTexture.image.videoWidth;
            imageHeight = imageTexture.image.videoHeight;
        } else if (imageTexture.image && imageTexture.image.naturalWidth) {
            // Image texture
            imageWidth = imageTexture.image.naturalWidth;
            imageHeight = imageTexture.image.naturalHeight;
        } else {
            // Fallback dimensions
            imageWidth = 1920;
            imageHeight = 1080;
        }
        
        if (!imageWidth || !imageHeight) return;
        
        const imageAspect = imageWidth / imageHeight;
        const canvasAspect = width / height;
        
        let scaleX, scaleY;
        
        // Maintain aspect ratio - fit the image within the canvas (object-fit: contain)
        if (imageAspect > canvasAspect) {
            // Image is wider than canvas - fit to width
            scaleX = 1.0;
            scaleY = canvasAspect / imageAspect;
        } else {
            // Image is taller than canvas - fit to height
            scaleX = imageAspect / canvasAspect;
            scaleY = 1.0;
        }
        
        // Calculate offset to center the image
        const offsetX = (1.0 - scaleX) * 0.5;
        const offsetY = (1.0 - scaleY) * 0.5;
        
        // Update uniforms safely
        try {
            distortionMaterial.uniforms.uImageScale.value.set(scaleX, scaleY);
            distortionMaterial.uniforms.uImageOffset.value.set(offsetX, offsetY);
            console.log('Image scale updated:', { scaleX, scaleY, offsetX, offsetY, imageAspect, canvasAspect });
        } catch (error) {
            console.warn('Error updating image scale:', error);
        }
    }

    function render() {
        if (!isInitialized) return;
        
        const { clientWidth, clientHeight } = canvas;
        if (clientWidth === 0 || clientHeight === 0) return;
        if (document.hidden) return;

        // Update video texture safely
        if (imageTexture && imageTexture.image && imageTexture.image.readyState >= 2) {
            try {
                imageTexture.needsUpdate = true;
            } catch (error) {
                console.warn('Error updating video texture:', error);
            }
        }

        // Update mouse
        updateMouse();
        
        // Update time for film grain animation
        const time = performance.now() * 0.001;
        distortionMaterial.uniforms.uTime.value = time;
        
        // Update particle system
        if (particleSystem) {
            particleSystem.material.uniforms.uTime.value = time;
        }
        
        // Update flowmap uniforms
        flowmapMaterial.uniforms.uMouse.value.copy(mouse.current);
        flowmapMaterial.uniforms.uVelocity.value.copy(mouse.smoothVelocity);
        flowmapMaterial.uniforms.uVelocity.value.multiplyScalar(config.velocityScale);

        // Ensure we have valid render targets
        if (!flowmapTargetA || !flowmapTargetB || !distortionTargetA || !distortionTargetB) {
            console.warn('Missing render targets, skipping render');
            return;
        }

        // Render flowmap (hidden - only for internal use)
        mesh.material = flowmapMaterial;
        flowmapMaterial.uniforms.uTexture.value = flowmapTargetB.texture;
        renderer.setRenderTarget(flowmapTargetA);
        renderer.render(mesh, camera);

        // Render distortion (this is what we see)
        mesh.material = distortionMaterial;
        distortionMaterial.uniforms.uFlowmap.value = flowmapTargetA.texture;
        distortionMaterial.uniforms.uPreviousFrame.value = distortionTargetB.texture;
        distortionMaterial.uniforms.uIsFirstFrame.value = isFirstFrame;
        
        renderer.setRenderTarget(distortionTargetA);
        renderer.render(mesh, camera);
        
        // Final render to screen (only the distortion, no flowmap)
        renderer.setRenderTarget(null);
        renderer.render(mesh, camera);

        // Swap render targets
        const tempFlowmap = flowmapTargetA;
        flowmapTargetA = flowmapTargetB;
        flowmapTargetB = tempFlowmap;

        const tempDistortion = distortionTargetA;
        distortionTargetA = distortionTargetB;
        distortionTargetB = tempDistortion;

        isFirstFrame = false;
    }

    function animate() {
        try {
            render();
        } catch (error) {
            console.error('Error in render loop:', error);
            // Try to recover by reinitializing
            setTimeout(() => {
                try {
                    init();
                } catch (reinitError) {
                    console.error('Failed to reinitialize:', reinitError);
                }
            }, 1000);
            return;
        }
        requestAnimationFrame(animate);
    }

    // Cleanup function

    // Cleanup function
    function cleanup() {
        canvas.removeEventListener('mousemove', onMouseMove);
        canvas.removeEventListener('mouseenter', onMouseEnter);
        canvas.removeEventListener('mouseleave', onMouseLeave);
        canvas.removeEventListener('touchstart', onTouchStart);
        canvas.removeEventListener('touchmove', onTouchMove);
        canvas.removeEventListener('touchend', onTouchEnd);
        window.removeEventListener('resize', throttledResize);
        
        // Clear resize timeout
        if (resizeTimeout) {
            clearTimeout(resizeTimeout);
        }

        if (flowmapTargetA) flowmapTargetA.dispose();
        if (flowmapTargetB) flowmapTargetB.dispose();
        if (distortionTargetA) distortionTargetA.dispose();
        if (distortionTargetB) distortionTargetB.dispose();
        if (imageTexture) imageTexture.dispose();
        if (flowmapMaterial) flowmapMaterial.dispose();
        if (distortionMaterial) distortionMaterial.dispose();
        renderer.dispose();
    }

    // Initialize when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // Expose cleanup for potential use
    window.cleanupDistortion = cleanup;
})();
