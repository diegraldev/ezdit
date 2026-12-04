// Offscreen "editor window" test scene: gradients, flat UI colours, thin lines,
// a moving cursor and a checkerboard strip (exercises chroma in NV12).
struct Globals {
    time: f32,
    _pad0: f32,
    _pad1: f32,
    _pad2: f32,
};

@group(0) @binding(0) var<uniform> globals: Globals;

struct VOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vi: u32) -> VOut {
    var corners = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -1.0),
        vec2<f32>(3.0, -1.0),
        vec2<f32>(-1.0, 3.0),
    );
    let p = corners[vi];
    var out: VOut;
    out.pos = vec4<f32>(p, 0.0, 1.0);
    out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
    return out;
}

fn sd_box(p: vec2<f32>, b: vec2<f32>, r: f32) -> f32 {
    let q = abs(p) - b + vec2<f32>(r);
    return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn fill(d: f32) -> f32 {
    return 1.0 - smoothstep(-1.0, 1.0, d);
}

fn checker(p: vec2<f32>) -> f32 {
    let c = floor(p / 24.0);
    return abs(c.x + c.y) - 2.0 * floor((c.x + c.y) * 0.5);
}

@fragment
fn fs_main(in: VOut) -> @location(0) vec4<f32> {
    let res = vec2<f32>(1920.0, 1080.0);
    let p = in.uv * res;
    let t = globals.time;

    // Background: deep gradient plus a slow warm glow.
    var col = mix(vec3<f32>(0.030, 0.035, 0.080), vec3<f32>(0.105, 0.055, 0.180), in.uv.y);
    let glow = exp(-length(p - vec2<f32>(res.x * 0.5, res.y * 0.30)) / 430.0);
    col += vec3<f32>(0.20, 0.10, 0.34) * glow;
    let grid_mask = clamp(step(0.955, fract(p.x / 48.0)) + step(0.955, fract(p.y / 48.0)), 0.0, 1.0);
    col += vec3<f32>(0.020, 0.028, 0.050) * grid_mask;

    // Centred editor window.
    let c = vec2<f32>(res.x * 0.5, res.y * 0.54);
    let half = vec2<f32>(res.x * 0.345, res.y * 0.315);
    let q = p - c;
    let window = fill(sd_box(q, half, 26.0));
    col = mix(col, vec3<f32>(0.955, 0.955, 0.968), window);

    // Title bar.
    let bar = window * step(abs(q.x), half.x - 2.0) * step(-half.y, q.y) * step(q.y, -half.y + 62.0);
    col = mix(col, vec3<f32>(0.890, 0.900, 0.930), bar);

    // Traffic lights.
    for (var i = 0; i < 3; i = i + 1) {
        let dot = vec2<f32>(-half.x + 34.0 + f32(i) * 30.0, -half.y + 31.0);
        let dm = 1.0 - smoothstep(8.0, 9.5, length(q - dot));
        let hues = array<vec3<f32>, 3>(
            vec3<f32>(0.98, 0.35, 0.32),
            vec3<f32>(0.98, 0.76, 0.26),
            vec3<f32>(0.30, 0.80, 0.38),
        );
        col = mix(col, hues[i], dm * bar);
    }

    // Sidebar.
    let sidebar = window
        * step(-half.x + 2.0, q.x) * step(q.x, -half.x + 158.0)
        * step(-half.y + 64.0, q.y) * step(q.y, half.y - 2.0);
    col = mix(col, vec3<f32>(0.915, 0.918, 0.940), sidebar);

    // Sidebar items.
    for (var i = 0; i < 6; i = i + 1) {
        let yy = -half.y + 108.0 + f32(i) * 46.0;
        let item = sidebar * step(-half.x + 24.0, q.x) * step(q.x, -half.x + 136.0)
            * step(yy - 10.0, q.y) * step(q.y, yy + 10.0);
        let tint = select(vec3<f32>(0.78, 0.79, 0.84), vec3<f32>(0.36, 0.42, 0.95), i == 1);
        col = mix(col, tint, item);
    }

    // Code rows with syntax colours.
    for (var i = 0; i < 9; i = i + 1) {
        let yy = -half.y + 112.0 + f32(i) * 38.0;
        let indent = select(0.0, 34.0, (i % 3) == 0);
        let w = 120.0 + 60.0 * f32((i * 7) % 5);
        let row = window
            * step(-half.x + 190.0 + indent, q.x) * step(q.x, -half.x + 190.0 + indent + w)
            * step(yy - 7.0, q.y) * step(q.y, yy + 7.0);
        let tone = select(
            select(vec3<f32>(0.72, 0.73, 0.78), vec3<f32>(0.30, 0.62, 0.90), (i % 2) == 0),
            vec3<f32>(0.90, 0.52, 0.30),
            i == 4,
        );
        col = mix(col, tone, row);
    }

    // Animated playhead sweeping the code area.
    let sweep = -half.x + 200.0 + (half.x * 2.0 - 240.0) * fract(t * 0.22);
    let playhead = window * step(abs(q.x - sweep), 2.0)
        * step(-half.y + 70.0, q.y) * step(q.y, half.y - 40.0);
    col = mix(col, vec3<f32>(0.95, 0.32, 0.42), playhead);

    // Chroma checkerboard strip.
    let strip_y = half.y - 34.0;
    let strip = window * step(abs(q.x), half.x - 20.0)
        * step(strip_y - 14.0, q.y) * step(q.y, strip_y + 14.0);
    let chk = checker(vec2<f32>(q.x + 4096.0, q.y - strip_y));
    col = mix(col, mix(vec3<f32>(0.08, 0.08, 0.10), vec3<f32>(0.97, 0.97, 0.99), chk), strip);

    // Moving cursor blob.
    let cursor = vec2<f32>(
        res.x * 0.5 + sin(t * 1.1) * res.x * 0.26,
        res.y * 0.5 + cos(t * 0.9) * res.y * 0.20,
    );
    let arrow = sd_box((p - cursor) * vec2<f32>(1.0, 1.35), vec2<f32>(10.0, 22.0), 4.0);
    let ring = 1.0 - smoothstep(2.0, 4.0, abs(arrow));
    col = mix(col, vec3<f32>(1.0), ring);
    col = mix(col, vec3<f32>(0.05, 0.05, 0.07), fill(arrow) * (1.0 - ring));

    return vec4<f32>(clamp(col, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);
}
