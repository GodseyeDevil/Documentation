"""
FORGE - Fusion 360 Kinematic Exporter for Three.js
Exports static resting STL meshes (at frame 0) + exact 4x4 transform matrices
for every assembly occurrence across N steps of a driving joint into motion.json.
"""

import adsk.core
import adsk.fusion
import json
import math
import os
import struct
import traceback


def matrix3d_to_col_major(mat: adsk.core.Matrix3D) -> list:
    """Return 16-element column-major array (in cm) matching THREE.Matrix4.fromArray()."""
    origin, x_vec, y_vec, z_vec = mat.getAsCoordinateSystem()
    return [
        round(x_vec.x, 6), round(x_vec.y, 6), round(x_vec.z, 6), 0.0,
        round(y_vec.x, 6), round(y_vec.y, 6), round(y_vec.z, 6), 0.0,
        round(z_vec.x, 6), round(z_vec.y, 6), round(z_vec.z, 6), 0.0,
        round(origin.x, 6), round(origin.y, 6), round(origin.z, 6), 1.0,
    ]


def extract_body_color_hex(body: adsk.fusion.BRepBody) -> str:
    """Safely extract RGB hex color from a BRepBody's Fusion appearance."""
    default_hex = "#c8ced6"
    try:
        app_obj = body.appearance
        if not app_obj:
            return default_hex
        for prop in app_obj.appearanceProperties:
            color_prop = adsk.core.ColorProperty.cast(prop)
            if color_prop and color_prop.value:
                c = color_prop.value
                # Ignore pure black fallback if another color exists unless explicit
                return "#{:02x}{:02x}{:02x}".format(c.red, c.green, c.blue)
    except Exception:
        pass
    return default_hex


def measure_binary_stl_diagonal(stl_path: str) -> float:
    """Compute 3D bounding diagonal directly from a binary STL to calibrate unit scale."""
    try:
        with open(stl_path, "rb") as f:
            f.read(80)
            tri_count_bytes = f.read(4)
            if len(tri_count_bytes) < 4:
                return 0.0
            tri_count = struct.unpack("<I", tri_count_bytes)[0]
            if tri_count == 0:
                return 0.0
            min_pt = [float("inf"), float("inf"), float("inf")]
            max_pt = [float("-inf"), float("-inf"), float("-inf")]
            for _ in range(tri_count):
                record = f.read(50)
                if len(record) < 50:
                    break
                vals = struct.unpack("<9f", record[12:48])
                for v_idx in range(3):
                    for k in range(3):
                        v = vals[v_idx * 3 + k]
                        if v < min_pt[k]:
                            min_pt[k] = v
                        if v > max_pt[k]:
                            max_pt[k] = v
            dx = max_pt[0] - min_pt[0]
            dy = max_pt[1] - min_pt[1]
            dz = max_pt[2] - min_pt[2]
            return math.sqrt(dx * dx + dy * dy + dz * dz)
    except Exception:
        return 0.0


def bbox_diagonal_cm(bbox: adsk.core.BoundingBox3D) -> float:
    dx = bbox.maxPoint.x - bbox.minPoint.x
    dy = bbox.maxPoint.y - bbox.minPoint.y
    dz = bbox.maxPoint.z - bbox.minPoint.z
    return math.sqrt(dx * dx + dy * dy + dz * dz)


def find_joint_motion(design: adsk.fusion.Design, joint_name: str):
    """Find a Joint by name in rootComponent (or nested occurrences) and return (joint, motion, kind)."""
    root = design.rootComponent
    candidates = list(root.joints) + list(root.allJoints)
    for j in candidates:
        if j.name == joint_name:
            rev = adsk.fusion.RevoluteJointMotion.cast(j.jointMotion)
            if rev:
                return j, rev, "revolute"
            cyl = adsk.fusion.CylindricalJointMotion.cast(j.jointMotion)
            if cyl:
                return j, cyl, "cylindrical"
            sld = adsk.fusion.SliderJointMotion.cast(j.jointMotion)
            if sld:
                return j, sld, "slider"
            return j, None, "unsupported"
    return None, None, None


def list_supported_joints(design: adsk.fusion.Design) -> list:
    """List names of all Revolute, Cylindrical, and Slider joints in the design."""
    root = design.rootComponent
    seen = set()
    names = []
    for j in list(root.joints) + list(root.allJoints):
        if j.name in seen:
            continue
        seen.add(j.name)
        m = j.jointMotion
        if (
            adsk.fusion.RevoluteJointMotion.cast(m)
            or adsk.fusion.CylindricalJointMotion.cast(m)
            or adsk.fusion.SliderJointMotion.cast(m)
        ):
            names.append(j.name)
    return names


def set_joint_value(motion, kind: str, user_val: float):
    """Set joint position: degrees for revolute/cylindrical, mm for slider."""
    if kind in ("revolute", "cylindrical"):
        motion.rotationValue = math.radians(user_val)
    elif kind == "slider":
        # Fusion internal length unit is cm; convert mm -> cm
        motion.slideValue = user_val / 10.0


def get_joint_value(motion, kind: str) -> float:
    """Read current joint position in degrees (revolute/cylindrical) or mm (slider)."""
    if kind in ("revolute", "cylindrical"):
        return math.degrees(motion.rotationValue)
    elif kind == "slider":
        return motion.slideValue * 10.0
    return 0.0


def sanitize_filename(text: str) -> str:
    return "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in text)


def run(context):
    ui = None
    try:
        app = adsk.core.Application.get()
        ui = app.userInterface
        design = adsk.fusion.Design.cast(app.activeProduct)

        if not design:
            ui.messageBox("Please open a Fusion 360 design before running this script.")
            return

        available_joints = list_supported_joints(design)
        if not available_joints:
            ui.messageBox(
                "No Revolute, Cylindrical, or Slider joints were found in this design."
            )
            return

        # 1. Ask user for driving joint name
        joint_hint = ", ".join(available_joints[:8])
        if len(available_joints) > 8:
            joint_hint += ", ..."
        joint_name, cancelled = ui.inputBox(
            f"Available joints: {joint_hint}\n\nEnter the driving Joint name:",
            "FORGE Kinematic Exporter (1/4)",
            available_joints[0],
        )
        if cancelled:
            return

        joint, motion, kind = find_joint_motion(design, joint_name.strip())
        if not joint:
            ui.messageBox(f'Joint "{joint_name}" was not found.')
            return
        if not motion:
            ui.messageBox(
                f'Joint "{joint_name}" is not a Revolute, Cylindrical, or Slider joint.'
            )
            return

        unit_label = "degrees" if kind in ("revolute", "cylindrical") else "mm"
        original_val = get_joint_value(motion, kind)

        # 2. Ask for start & end values
        start_str, cancelled = ui.inputBox(
            f"Start value ({unit_label}) for frame 0:",
            "FORGE Kinematic Exporter (2/4)",
            f"{round(original_val, 3)}",
        )
        if cancelled:
            return
        start_val = float(start_str)

        default_end = start_val + (90.0 if unit_label == "degrees" else 50.0)
        end_str, cancelled = ui.inputBox(
            f"End value ({unit_label}) for final frame:",
            "FORGE Kinematic Exporter (3/4)",
            f"{round(default_end, 3)}",
        )
        if cancelled:
            return
        end_val = float(end_str)

        # 3. Ask for frame count
        steps_str, cancelled = ui.inputBox(
            "Number of animation frames (recommended: 40 - 90):",
            "FORGE Kinematic Exporter (4/4)",
            "60",
        )
        if cancelled:
            return
        num_steps = max(2, int(steps_str))

        # 4. Ask for output folder
        folder_dlg = ui.createFolderDialog()
        folder_dlg.title = "Select Output Folder for meshes/ and motion.json"
        if folder_dlg.showDialog() != adsk.core.DialogResults.DialogOK:
            return
        out_dir = folder_dlg.folder
        meshes_dir = os.path.join(out_dir, "meshes")
        os.makedirs(meshes_dir, exist_ok=True)

        # Move joint to frame 0 before exporting resting STL geometry
        set_joint_value(motion, kind, start_val)
        adsk.doEvents()
        app.activeViewport.refresh()

        root = design.rootComponent
        export_mgr = design.exportManager

        # Collect visible leaf occurrences + any direct root bodies
        tracked_occurrences = []
        occ_entries = []
        stl_to_cm_scale = None

        # Root-level static bodies (if any)
        root_mesh_idx = 0
        for body in root.bRepBodies:
            if not body.isVisible:
                continue
            fname = f"root_{root_mesh_idx}_{sanitize_filename(body.name)}.stl"
            fpath = os.path.join(meshes_dir, fname)
            stl_opts = export_mgr.createSTLExportOptions(body, fpath)
            stl_opts.isBinaryFormat = True
            stl_opts.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementMedium
            export_mgr.execute(stl_opts)

            if stl_to_cm_scale is None:
                cm_diag = bbox_diagonal_cm(body.boundingBox)
                stl_diag = measure_binary_stl_diagonal(fpath)
                if cm_diag > 1e-5 and stl_diag > 1e-5:
                    stl_to_cm_scale = cm_diag / stl_diag

            occ_entries.append({
                "id": f"root_body_{root_mesh_idx}",
                "name": body.name,
                "isStatic": True,
                "meshes": [{
                    "file": f"meshes/{fname}",
                    "color": extract_body_color_hex(body),
                }],
                "restMatrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
                "frames": [],
            })
            root_mesh_idx += 1

        # Assembly occurrences
        for occ_idx, occ in enumerate(root.allOccurrences):
            if not occ.isLightBulbOn:
                continue
            # Only export occurrences that directly own bodies (avoids duplicating nested assemblies)
            direct_bodies = [b for b in occ.bRepBodies if b.isVisible]
            if not direct_bodies:
                continue

            occ_id = f"occ_{occ_idx}_{sanitize_filename(occ.name)}"
            mesh_list = []
            for b_idx, body in enumerate(direct_bodies):
                fname = f"{occ_id}_b{b_idx}.stl"
                fpath = os.path.join(meshes_dir, fname)
                stl_opts = export_mgr.createSTLExportOptions(body, fpath)
                stl_opts.isBinaryFormat = True
                stl_opts.meshRefinement = adsk.fusion.MeshRefinementSettings.MeshRefinementMedium
                export_mgr.execute(stl_opts)

                if stl_to_cm_scale is None:
                    # Use rotation-invariant 3D bounding diagonal in cm vs STL diagonal
                    cm_diag = bbox_diagonal_cm(body.boundingBox)
                    stl_diag = measure_binary_stl_diagonal(fpath)
                    if cm_diag > 1e-5 and stl_diag > 1e-5:
                        stl_to_cm_scale = cm_diag / stl_diag

                mesh_list.append({
                    "file": f"meshes/{fname}",
                    "color": extract_body_color_hex(body),
                })

            tracked_occurrences.append((occ, len(occ_entries)))
            occ_entries.append({
                "id": occ_id,
                "name": occ.name,
                "isStatic": False,
                "meshes": mesh_list,
                "restMatrix": matrix3d_to_col_major(occ.transform2),
                "frames": [],
            })

        if stl_to_cm_scale is None:
            stl_to_cm_scale = 1.0

        # Step through frames 0 .. num_steps - 1 and record transform2 matrices
        for step in range(num_steps):
            t = step / (num_steps - 1)
            val = start_val + (end_val - start_val) * t
            set_joint_value(motion, kind, val)
            adsk.doEvents()
            app.activeViewport.refresh()

            for occ, entry_idx in tracked_occurrences:
                occ_entries[entry_idx]["frames"].append(
                    matrix3d_to_col_major(occ.transform2)
                )

        # Restore original joint position
        set_joint_value(motion, kind, original_val)
        adsk.doEvents()
        app.activeViewport.refresh()

        motion_data = {
            "version": 2,
            "meshSpace": "local",
            "designName": design.rootComponent.name,
            "jointName": joint.name,
            "jointKind": kind,
            "unitLabel": unit_label,
            "startValue": start_val,
            "endValue": end_val,
            "frameCount": num_steps,
            "stlToCmScale": round(stl_to_cm_scale, 6),
            "occurrences": occ_entries,
        }

        json_path = os.path.join(out_dir, "motion.json")
        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(motion_data, f, separators=(",", ":"))

        ui.messageBox(
            f"Export complete!\n\n"
            f"Occurrences exported: {len(occ_entries)}\n"
            f"Frames recorded: {num_steps}\n"
            f"STL->cm scale factor: {round(stl_to_cm_scale, 4)}\n"
            f"Saved to: {out_dir}"
        )

    except Exception:
        if ui:
            ui.messageBox(f"Export failed:\n{traceback.format_exc()}")
