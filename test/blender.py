# Reads each exported file with Blender and prints what it found. Run by test/mesh.js.
import bpy, json, sys
import bmesh
out = {}
for f in sys.argv[sys.argv.index("--") + 1:]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    k = f.rsplit(".", 1)[1]
    try:
        if k in ("glb", "gltf"): bpy.ops.import_scene.gltf(filepath=f)
        elif k == "fbx": bpy.ops.import_scene.fbx(filepath=f)
        elif k == "obj": bpy.ops.wm.obj_import(filepath=f)
        elif k == "stl": bpy.ops.wm.stl_import(filepath=f, global_scale=0.001)
        elif k == "ply": bpy.ops.wm.ply_import(filepath=f)
        elif k == "usdz": bpy.ops.wm.usd_import(filepath=f)
        bpy.context.view_layer.update()
        lo, hi, vol, names, mats = [1e9] * 3, [-1e9] * 3, 0, [], {}
        for o in bpy.context.scene.objects:
            if o.type != "MESH": continue
            names.append(o.name)
            for v in o.data.vertices:
                p = o.matrix_world @ v.co
                for i in range(3): lo[i] = min(lo[i], p[i]); hi[i] = max(hi[i], p[i])
            b = bmesh.new(); b.from_mesh(o.data); b.transform(o.matrix_world); vol += b.calc_volume(signed=True); b.free()
            for m in o.data.materials:
                n = m.node_tree.nodes.get("Principled BSDF") if m and m.node_tree else None
                if n: mats[m.name] = [round(x, 3) for x in n.inputs["Base Color"].default_value[:3]] + [round(n.inputs["Alpha"].default_value, 3)]
        out[k] = dict(lo=lo, hi=hi, vol=vol, names=sorted(names), mats=mats)
    except Exception as e: out[k] = dict(error=str(e))
print("RESULT " + json.dumps(out))
