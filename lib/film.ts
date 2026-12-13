import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// The pieces of an off-screen "film": a half-float, multisampled buffer the
// scene is drawn into before the last pass puts it on the canvas. Shared by the
// Starship view's camera look (components/camera-look) and the space city's
// park (components/habitat-walk), so the bloom below exists once.

/**
 * Most samples the film buffer may use (up to 4), or 0 to render straight to
 * the canvas: it needs float colour buffers that multisample (WebGL 2), and
 * not the Oculus browser, where three drops the multisampled image after each
 * resolve.
 */
export function filmSamples(gl: THREE.WebGLRenderer) {
  if (/OculusBrowser/.test(navigator.userAgent)) return 0;
  const ctx = gl.getContext();
  if (ctx.isContextLost()) return 0;
  if (!gl.extensions.has('EXT_color_buffer_float') && !gl.extensions.has('EXT_color_buffer_half_float')) return 0;
  if (typeof WebGL2RenderingContext === 'undefined' || !(ctx instanceof WebGL2RenderingContext)) return 0;
  const counts = ctx.getInternalformatParameter(ctx.RENDERBUFFER, ctx.RGBA16F, ctx.SAMPLES) as Int32Array | null;
  if (!counts || counts.length === 0) return 0;
  return Math.min(4, Math.max(...counts));
}

/**
 * UnrealBloomPass (three r187) without its last step: the glow stays in its
 * own small texture (`glow`) for the finish pass to add, instead of being
 * blended into the multisampled film, which costs a full-size multisampled
 * blend and a second resolve every frame. The steps are r187's render(),
 * minus that blend; check them after a three upgrade.
 */
export class GlowPass extends UnrealBloomPass {
  private quad = new FullScreenQuad();
  private oldClear = new THREE.Color();
  get glow() {
    return this.renderTargetsHorizontal[0].texture;
  }
  render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget | null, read: THREE.WebGLRenderTarget) {
    renderer.getClearColor(this.oldClear);
    const clearAlpha = renderer.getClearAlpha();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(this.clearColor, 0);
    // The bright parts.
    const high = this.highPassUniforms as Record<string, THREE.IUniform>;
    high.tDiffuse.value = read.texture;
    high.luminosityThreshold.value = this.threshold;
    this.quad.material = this.materialHighPassFilter;
    renderer.setRenderTarget(this.renderTargetBright);
    renderer.clear();
    this.quad.render(renderer);
    // Blurred at each size.
    const dirs = UnrealBloomPass as unknown as { BlurDirectionX: THREE.Vector2; BlurDirectionY: THREE.Vector2 };
    let input = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i++) {
      const blur = this.separableBlurMaterials[i] as THREE.ShaderMaterial;
      this.quad.material = blur;
      blur.uniforms.colorTexture.value = input.texture;
      blur.uniforms.direction.value = dirs.BlurDirectionX;
      renderer.setRenderTarget(this.renderTargetsHorizontal[i]);
      renderer.clear();
      this.quad.render(renderer);
      blur.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture;
      blur.uniforms.direction.value = dirs.BlurDirectionY;
      renderer.setRenderTarget(this.renderTargetsVertical[i]);
      renderer.clear();
      this.quad.render(renderer);
      input = this.renderTargetsVertical[i];
    }
    // All sizes together, into renderTargetsHorizontal[0].
    const composite = this.compositeMaterial as THREE.ShaderMaterial;
    this.quad.material = composite;
    composite.uniforms.bloomStrength.value = this.strength;
    composite.uniforms.bloomRadius.value = this.radius;
    composite.uniforms.bloomTintColors.value = this.bloomTintColors;
    renderer.setRenderTarget(this.renderTargetsHorizontal[0]);
    renderer.clear();
    this.quad.render(renderer);
    renderer.setClearColor(this.oldClear, clearAlpha);
    renderer.autoClear = autoClear;
  }
  dispose() {
    super.dispose();
    this.quad.dispose();
  }
}
