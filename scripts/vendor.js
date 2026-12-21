// Copies what the page uses from node_modules into app/vendor, so it loads without a bundler: clipper-lib (polygon
// union and offset) as is, and the parts of three.js the viewer uses, following their imports and rewriting the bare
// "three" import to a relative path. node scripts/vendor.js   (run by npm run build-win)
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, ".."), src = path.join(root, "node_modules", "three"), out = path.join(root, "app", "vendor", "three");
const entries = ["build/three.module.js", "examples/jsm/controls/OrbitControls.js", "examples/jsm/controls/TransformControls.js",
  "examples/jsm/loaders/GLTFLoader.js", "examples/jsm/loaders/FBXLoader.js", "examples/jsm/loaders/OBJLoader.js",
  "examples/jsm/exporters/GLTFExporter.js", "examples/jsm/utils/BufferGeometryUtils.js", "examples/jsm/utils/SkeletonUtils.js"];
fs.rmSync(out, { recursive: true, force: true });
const done = new Set(), queue = [...entries];
while (queue.length) {
  const rel = queue.shift();
  if (done.has(rel)) continue;
  done.add(rel);
  let text = fs.readFileSync(path.join(src, rel), "utf8");
  const dir = path.posix.dirname(rel);
  text = text.replace(/(from\s+|import\s*\(\s*|import\s+)(['"])([^'"]+)\2/g, (m, pre, q, spec) => {
    let target;
    if (spec === "three") target = "build/three.module.js";
    else if (spec.startsWith(".")) target = path.posix.normalize(path.posix.join(dir, spec));
    else return m;
    queue.push(target);
    let r = path.posix.relative(dir, target); if (!r.startsWith(".")) r = "./" + r;
    return pre + q + r + q;
  });
  fs.mkdirSync(path.join(out, dir), { recursive: true });
  fs.writeFileSync(path.join(out, rel), text);
}
fs.copyFileSync(path.join(src, "LICENSE"), path.join(out, "LICENSE"));
fs.writeFileSync(path.join(out, "package.json"), '{ "type": "module" }\n'); // so the Node tests can import it too
console.log("three.js", require(path.join(src, "package.json")).version, "->", path.relative(root, out), `(${done.size} files)`);
const clip = path.join(root, "node_modules", "clipper-lib"), cout = path.join(root, "app", "vendor", "clipper");
fs.mkdirSync(cout, { recursive: true });
for (const f of ["clipper.js", "License.txt"]) if (fs.existsSync(path.join(clip, f))) fs.copyFileSync(path.join(clip, f), path.join(cout, f));
console.log("clipper-lib", require(path.join(clip, "package.json")).version, "->", path.relative(root, cout));
