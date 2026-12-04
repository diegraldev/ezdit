// BT.709 limited-range R'G'B' -> interleaved UV plane, packed U0V0U1V1 per word.
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> dst: array<u32>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    let dims = textureDimensions(src);
    let uv_width = dims.x / 2;
    let uv_height = dims.y / 2;
    if (id.x * 2 >= uv_width || id.y >= uv_height) {
        return;
    }
    let base = vec2<i32>(i32(id.x * 4), i32(id.y * 2));

    // Two 2x2 boxes -> two U/V pairs -> one u32 (U0 V0 U1 V1).
    let a = (textureLoad(src, base + vec2<i32>(0, 0), 0).rgb
        + textureLoad(src, base + vec2<i32>(1, 0), 0).rgb
        + textureLoad(src, base + vec2<i32>(0, 1), 0).rgb
        + textureLoad(src, base + vec2<i32>(1, 1), 0).rgb) * 0.25;
    let b = (textureLoad(src, base + vec2<i32>(2, 0), 0).rgb
        + textureLoad(src, base + vec2<i32>(3, 0), 0).rgb
        + textureLoad(src, base + vec2<i32>(2, 1), 0).rgb
        + textureLoad(src, base + vec2<i32>(3, 1), 0).rgb) * 0.25;

    let ya = dot(a, vec3<f32>(0.2126, 0.7152, 0.0722));
    let yb = dot(b, vec3<f32>(0.2126, 0.7152, 0.0722));
    let u0 = u32(128.0 + 224.0 * ((a.b - ya) / 1.8556));
    let v0 = u32(128.0 + 224.0 * ((a.r - ya) / 1.5748));
    let u1 = u32(128.0 + 224.0 * ((b.b - yb) / 1.8556));
    let v1 = u32(128.0 + 224.0 * ((b.r - yb) / 1.5748));

    let words_per_row = dims.x / 4;
    let offset = (dims.x * dims.y) / 4;
    dst[offset + id.y * words_per_row + id.x] =
        (u0 & 0xFFu) | ((v0 & 0xFFu) << 8u) | ((u1 & 0xFFu) << 16u) | ((v1 & 0xFFu) << 24u);
}
