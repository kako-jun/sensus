#version 300 es
// 細部消失（Detail Loss）シミュレーション。
// 各ピクセルを所属タイルの中心点の色で置き換えることで、
// のっぺりとした塊に見える視覚的効果を実現する（pixelation）。
// CPU 実装（vision::detail_loss_with_cell_size）と同一モデル:
// タイルサイズは uCellSize で決まり、uStrength はタイル中心色と
// 元画素値の linear sRGB 空間での blend 係数（0.0 = 恒等, 1.0 = 完全な pixelation）。
// kako-jun/sensus#190: 以前は strength からタイルサイズを導出する別モデル
// （CPU の vision::detail_loss 相当）で、
// Filter::DetailLoss { cell_size } を CPU 経路と同じ見え方で描けなかった。
// GLSL は apply(Filter::DetailLoss) 経路（detail_loss_with_cell_size）に統一した。
precision mediump float;
uniform sampler2D uTexture;
uniform float uStrength;
uniform float uCellSize;
uniform vec2 uResolution;
in vec2 vTexCoord;
out vec4 fragColor;

// sRGB -> linear
float srgb_to_linear(float c) {
    return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}
// linear -> sRGB
float linear_to_srgb(float c) {
    return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}

void main() {
    // tile_size = max(uCellSize, 1.0)（CPU: cell_size.max(1)）
    float tile_size = max(uCellSize, 1.0);

    // UV をタイル境界にスナップし、タイル中心1点をサンプリング
    vec2 px = vTexCoord * uResolution;
    vec2 tile_origin = floor(px / tile_size) * tile_size;
    vec2 center_px = tile_origin + tile_size * 0.5;
    vec2 center_uv = clamp(center_px / uResolution, 0.0, 1.0);

    vec4 s = texture(uTexture, center_uv);
    vec3 tile_lin = vec3(srgb_to_linear(s.r), srgb_to_linear(s.g), srgb_to_linear(s.b));
    vec4 orig = texture(uTexture, vTexCoord);
    vec3 orig_lin = vec3(srgb_to_linear(orig.r), srgb_to_linear(orig.g), srgb_to_linear(orig.b));
    // strength で linear blend（0.0 = 原色, 1.0 = 完全 pixelation。CPU の lerp と同一）
    vec3 lin = mix(orig_lin, tile_lin, uStrength);
    fragColor = vec4(linear_to_srgb(lin.r), linear_to_srgb(lin.g), linear_to_srgb(lin.b), orig.a);
}
