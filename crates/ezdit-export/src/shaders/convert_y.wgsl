// BT.709 limited-range R'G'B' -> luma plane, packed 4 pixels per u32 word.
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> dst: array<u32>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    let dims = textureDimensions(src);
    if (id.x * 4 >= dims.x || id.y >= dims.y) {
        return;
    }
    let x = i32(id.x * 4);
    let y = i32(id.y);
    let word = u32(dot(textureLoad(src, vec2<i32>(x + 0, y), 0).rgb, vec3<f32>(0.2126, 0.7152, 0.0722)) * 219.0 + 16.0);
    let w1 = u32(dot(textureLoad(src, vec2<i32>(x + 1, y), 0).rgb, vec3<f32>(0.2126, 0.7152, 0.0722)) * 219.0 + 16.0);
    let w2 = u32(dot(textureLoad(src, vec2<i32>(x + 2, y), 0).rgb, vec3<f32>(0.2126, 0.7152, 0.0722)) * 219.0 + 16.0);
    let w3 = u32(dot(textureLoad(src, vec2<i32>(x + 3, y), 0).rgb, vec3<f32>(0.2126, 0.7152, 0.0722)) * 219.0 + 16.0);
    dst[id.y * (dims.x / 4) + id.x] = (word & 0xFFu) | ((w1 & 0xFFu) << 8u) | ((w2 & 0xFFu) << 16u) | ((w3 & 0xFFu) << 24u);
}
