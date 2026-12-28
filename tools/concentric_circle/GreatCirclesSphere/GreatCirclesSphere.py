"""Fusion 360 Script: Great Circles on a Sphere with Equal-Arc Intersections.

Generates n great circles sharing the same sphere center and radius such that
every arc segment between adjacent intersection (meeting) points has equal
arc length.

Mathematical constraint summary:
1. Equal-Arc Polyhedral Networks (non-coaxial, uniform across the sphere):
   Only n in {2, 3, 4, 6} are mathematically possible on a sphere:
   - n = 2 : Orthogonal Dihedron   (2 meeting points,   4 arcs of 180 deg)
   - n = 3 : Octahedral Grid       (6 meeting points,  12 arcs of  90 deg)
   - n = 4 : Cuboctahedral Grid    (12 meeting points, 24 arcs of  60 deg)
   - n = 6 : Icosidodecahedral     (30 meeting points, 60 arcs of  36 deg)
   (n = 5 and n >= 7 cannot form a uniform non-coaxial equal-arc network.)

2. Coaxial Meridian Pencil (all circles share one polar diameter):
   Possible for any integer n >= 2:
   - Circles are spaced equally by 180/n degrees in azimuth.
   - All circles meet at the 2 poles, giving 2n arcs of 180 deg each.
"""

import math
import traceback
import adsk.core
import adsk.fusion

CMD_ID = 'GreatCirclesSphereCmd'
CMD_NAME = 'Great Circles on Sphere'
CMD_DESC = (
    'Generate n great circles on a sphere with equal arc distances '
    'between adjacent meeting points.'
)

MODE_POLYHEDRAL = 'polyhedral'
MODE_COAXIAL = 'coaxial'

POLYHEDRAL_SPECS = {
    2: {
        'label': '2 Circles - Orthogonal Dihedron (180 deg arcs)',
        'name': 'Orthogonal Dihedron',
        'arc_deg': 180.0,
    },
    3: {
        'label': '3 Circles - Octahedral Grid (90 deg arcs)',
        'name': 'Octahedral Grid',
        'arc_deg': 90.0,
    },
    4: {
        'label': '4 Circles - Cuboctahedral Grid (60 deg arcs)',
        'name': 'Cuboctahedral Grid',
        'arc_deg': 60.0,
    },
    6: {
        'label': '6 Circles - Icosidodecahedral Grid (36 deg arcs)',
        'name': 'Icosidodecahedral Grid',
        'arc_deg': 36.0,
    },
}

_handlers = []


# ---------------------------------------------------------------------------
# Spherical Geometry Helpers (pure math)
# ---------------------------------------------------------------------------

def _normalize(v):
    """Return unit vector (x, y, z) and ensure z >= 0 canonical hemisphere."""
    x, y, z = v
    length = math.sqrt(x * x + y * y + z * z)
    if length < 1e-12:
        raise ValueError('Zero-length normal vector encountered.')
    x, y, z = x / length, y / length, z / length
    if z < -1e-9 or (abs(z) <= 1e-9 and (y < -1e-9 or (abs(y) <= 1e-9 and x < 0.0))):
        x, y, z = -x, -y, -z
    return (x, y, z)


def _cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _orthonormal_basis(normal):
    """Return two orthonormal unit vectors (u, v) spanning the plane of normal."""
    nx, ny, nz = normal
    ref = (1.0, 0.0, 0.0) if abs(nx) < 0.9 else (0.0, 1.0, 0.0)
    u_raw = _cross(normal, ref)
    u_len = math.sqrt(_dot(u_raw, u_raw))
    u = (u_raw[0] / u_len, u_raw[1] / u_len, u_raw[2] / u_len)
    v = _cross(normal, u)
    return u, v


def get_great_circle_normals(mode, count):
    """Return list of canonical unit normal vectors for the chosen mode and n."""
    if mode == MODE_COAXIAL:
        if count < 2:
            raise ValueError('Coaxial mode requires at least 2 great circles.')
        normals = []
        for k in range(count):
            angle = k * math.pi / count
            normals.append(_normalize((math.cos(angle), math.sin(angle), 0.0)))
        return normals

    if count == 2:
        raw = [(1.0, 0.0, 0.0), (0.0, 1.0, 0.0)]
    elif count == 3:
        raw = [(1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)]
    elif count == 4:
        raw = [
            (1.0, 1.0, 1.0),
            (1.0, 1.0, -1.0),
            (1.0, -1.0, 1.0),
            (-1.0, 1.0, 1.0),
        ]
    elif count == 6:
        phi = (1.0 + math.sqrt(5.0)) / 2.0
        raw = [
            (0.0, 1.0, phi),
            (0.0, -1.0, phi),
            (1.0, phi, 0.0),
            (-1.0, phi, 0.0),
            (phi, 0.0, 1.0),
            (phi, 0.0, -1.0),
        ]
    else:
        raise ValueError(
            f'Polyhedral equal-arc mode only supports n in {{2, 3, 4, 6}}; got {count}.'
        )
    return [_normalize(n) for n in raw]


def compute_intersections_and_arcs(normals):
    """Compute unique unit meeting points and ordered arc angles per circle.

    Returns:
        unique_points: list of unit vectors (x, y, z) on the unit sphere.
        per_circle: list of dicts with keys 'normal', 'u', 'v', 'angles'.
    """
    unique_points = []
    tol = 1e-6

    def _add_unique(pt):
        for existing in unique_points:
            dx = pt[0] - existing[0]
            dy = pt[1] - existing[1]
            dz = pt[2] - existing[2]
            if dx * dx + dy * dy + dz * dz < tol * tol:
                return
        unique_points.append(pt)

    n = len(normals)
    for i in range(n):
        for j in range(i + 1, n):
            c = _cross(normals[i], normals[j])
            c_len = math.sqrt(_dot(c, c))
            if c_len > 1e-7:
                unit_p = (c[0] / c_len, c[1] / c_len, c[2] / c_len)
                _add_unique(unit_p)
                _add_unique((-unit_p[0], -unit_p[1], -unit_p[2]))

    per_circle = []
    for normal in normals:
        u, v = _orthonormal_basis(normal)
        angles = []
        for pt in unique_points:
            if abs(_dot(pt, normal)) < 1e-5:
                theta = math.atan2(_dot(pt, v), _dot(pt, u))
                angles.append(theta)
        angles.sort()
        per_circle.append({
            'normal': normal,
            'u': u,
            'v': v,
            'angles': angles,
        })

    return unique_points, per_circle


def summarize_geometry(mode, count, radius_cm):
    """Return exact counts and arc metrics for UI display."""
    normals = get_great_circle_normals(mode, count)
    unique_pts, per_circle = compute_intersections_and_arcs(normals)
    meeting_count = len(unique_pts)
    arc_count = sum(len(c['angles']) for c in per_circle)
    segs_per_circle = len(per_circle[0]['angles']) if per_circle else 0
    arc_rad = (2.0 * math.pi / segs_per_circle) if segs_per_circle > 0 else 0.0
    arc_deg = math.degrees(arc_rad)
    arc_len_cm = radius_cm * arc_rad
    name = (
        'Coaxial Meridian Pencil'
        if mode == MODE_COAXIAL
        else POLYHEDRAL_SPECS[count]['name']
    )
    return {
        'name': name,
        'n_circles': count,
        'meeting_points': meeting_count,
        'arc_segments': arc_count,
        'segs_per_circle': segs_per_circle,
        'arc_deg': arc_deg,
        'arc_len_cm': arc_len_cm,
    }


# ---------------------------------------------------------------------------
# Fusion 360 Geometry Builder
# ---------------------------------------------------------------------------

def _create_horizontal_plane(comp, center_z):
    """Return XY plane offset to z = center_z."""
    if abs(center_z) < 1e-7:
        return comp.xYConstructionPlane
    planes = comp.constructionPlanes
    plane_in = planes.createInput()
    plane_in.setByOffset(
        comp.xYConstructionPlane,
        adsk.core.ValueInput.createByReal(center_z),
    )
    horiz_plane = planes.add(plane_in)
    horiz_plane.name = 'Center_Horizontal_Plane'
    horiz_plane.isLightBulbOn = False
    return horiz_plane


def _plane_normal(plane_geom):
    """Return unit normal vector of an adsk.core.Plane via U x V."""
    n = plane_geom.uDirection.crossProduct(plane_geom.vDirection)
    n.normalize()
    return n


def _get_or_create_axis_line(ref_sketch, axis_cache, center, radius, dx, dy):
    """Return an existing or new horizontal construction line through center."""
    # Canonicalize direction so (dx, dy) and (-dx, -dy) share one key.
    if dy < -1e-9 or (abs(dy) <= 1e-9 and dx < 0.0):
        dx, dy = -dx, -dy

    for cached_dx, cached_dy, cached_line in axis_cache:
        if abs(dx - cached_dx) < 1e-6 and abs(dy - cached_dy) < 1e-6:
            return cached_line

    p1_world = adsk.core.Point3D.create(
        center.x - dx * radius, center.y - dy * radius, center.z
    )
    p2_world = adsk.core.Point3D.create(
        center.x + dx * radius, center.y + dy * radius, center.z
    )
    p1_sk = ref_sketch.modelToSketchSpace(p1_world)
    p2_sk = ref_sketch.modelToSketchSpace(p2_world)
    axis_line = ref_sketch.sketchCurves.sketchLines.addByTwoPoints(p1_sk, p2_sk)
    axis_line.isConstruction = True
    axis_cache.append((dx, dy, axis_line))
    return axis_line


def _create_circle_plane(comp, horiz_plane, ref_sketch, axis_cache, center, radius, normal, idx):
    """Create a ConstructionPlane passing through center with the given normal."""
    nx, ny, nz = normal
    planes = comp.constructionPlanes
    horiz_len = math.sqrt(nx * nx + ny * ny)

    if horiz_len < 1e-7:
        plane_in = planes.createInput()
        plane_in.setByOffset(horiz_plane, adsk.core.ValueInput.createByReal(0.0))
        cplane = planes.add(plane_in)
        cplane.name = f'GreatCircle_{idx + 1}_Plane'
        cplane.isLightBulbOn = False
        return cplane

    # Intersection of the circle's plane with z = center.z
    dx = -ny / horiz_len
    dy = nx / horiz_len
    axis_line = _get_or_create_axis_line(ref_sketch, axis_cache, center, radius, dx, dy)

    tilt = math.acos(max(-1.0, min(1.0, nz)))
    plane_in = planes.createInput()
    plane_in.setByAngle(
        axis_line,
        adsk.core.ValueInput.createByReal(tilt),
        horiz_plane,
    )
    cplane = planes.add(plane_in)

    # Verify the plane normal matches +/- target normal (handles Fusion rotation sign).
    actual = _plane_normal(cplane.geometry)
    if abs(actual.x * nx + actual.y * ny + actual.z * nz) < 0.999:
        cplane.deleteMe()
        plane_in = planes.createInput()
        plane_in.setByAngle(
            axis_line,
            adsk.core.ValueInput.createByReal(-tilt),
            horiz_plane,
        )
        cplane = planes.add(plane_in)

    cplane.name = f'GreatCircle_{idx + 1}_Plane'
    cplane.isLightBulbOn = False
    return cplane


def _create_reference_sphere(comp, horiz_plane, center, radius):
    """Create a translucent reference sphere body via parametric semicircle revolve."""
    sk = comp.sketches.add(horiz_plane)
    sk.name = 'Reference_Sphere_Profile'
    c_sk = sk.modelToSketchSpace(center)
    p_bot = adsk.core.Point3D.create(c_sk.x, c_sk.y - radius, 0.0)
    p_top = adsk.core.Point3D.create(c_sk.x, c_sk.y + radius, 0.0)

    sk.sketchCurves.sketchArcs.addByCenterStartSweep(c_sk, p_bot, math.pi)
    axis_line = sk.sketchCurves.sketchLines.addByTwoPoints(p_bot, p_top)

    prof = sk.profiles.item(0)
    revolves = comp.features.revolveFeatures
    rev_in = revolves.createInput(
        prof, axis_line, adsk.fusion.FeatureOperations.NewBodyFeatureOperation
    )
    rev_in.setAngleExtent(False, adsk.core.ValueInput.createByReal(2.0 * math.pi))
    rev_feat = revolves.add(rev_in)

    sphere_body = rev_feat.bodies.item(0)
    sphere_body.name = 'Reference_Sphere'
    sphere_body.opacity = 0.35
    sk.isVisible = False
    return sphere_body


def _pt_on_circle(center, radius, u, v, theta):
    c = math.cos(theta)
    s = math.sin(theta)
    return adsk.core.Point3D.create(
        center.x + radius * (c * u[0] + s * v[0]),
        center.y + radius * (c * u[1] + s * v[1]),
        center.z + radius * (c * u[2] + s * v[2]),
    )


def build_great_circles(
    design,
    mode,
    count,
    center,
    radius,
    split_arcs,
    create_points,
    create_sphere,
    create_pipes,
    pipe_diameter,
):
    """Build the full great-circle assembly inside a new subcomponent."""
    root = design.rootComponent
    occ = root.occurrences.addNewComponent(adsk.core.Matrix3D.create())
    comp = occ.component
    tag = 'Coaxial' if mode == MODE_COAXIAL else POLYHEDRAL_SPECS[count]['name'].replace(' ', '')
    comp.name = f'GreatCircles_{count}_{tag}'

    normals = get_great_circle_normals(mode, count)
    unique_unit_pts, per_circle = compute_intersections_and_arcs(normals)

    horiz_plane = _create_horizontal_plane(comp, center.z)
    ref_sketch = comp.sketches.add(horiz_plane)
    ref_sketch.name = 'Ref_Plane_Axes'

    if create_sphere:
        _create_reference_sphere(comp, horiz_plane, center, radius)

    # Track one associative SketchPoint per unique meeting point for ConstructionPoints.
    meeting_sketch_points = []
    seen_unit_pts = []

    def _register_meeting_point(unit_pt, sk_pt):
        if not create_points:
            return
        for existing in seen_unit_pts:
            dx = unit_pt[0] - existing[0]
            dy = unit_pt[1] - existing[1]
            dz = unit_pt[2] - existing[2]
            if dx * dx + dy * dy + dz * dz < 1e-10:
                return
        seen_unit_pts.append(unit_pt)
        meeting_sketch_points.append(sk_pt)

    pipes = comp.features.pipeFeatures
    axis_cache = []

    for idx, c_data in enumerate(per_circle):
        normal = c_data['normal']
        u = c_data['u']
        v = c_data['v']
        angles = c_data['angles']

        cplane = _create_circle_plane(
            comp, horiz_plane, ref_sketch, axis_cache, center, radius, normal, idx
        )
        sk = comp.sketches.add(cplane)
        sk.name = f'GreatCircle_{idx + 1}'
        sk.isComputeDeferred = True

        # Add sketch points at every meeting point on this great circle.
        sk_pts_on_circle = []
        for theta in angles:
            cos_t = math.cos(theta)
            sin_t = math.sin(theta)
            unit_pt = (
                cos_t * u[0] + sin_t * v[0],
                cos_t * u[1] + sin_t * v[1],
                cos_t * u[2] + sin_t * v[2],
            )
            world_pt = adsk.core.Point3D.create(
                center.x + radius * unit_pt[0],
                center.y + radius * unit_pt[1],
                center.z + radius * unit_pt[2],
            )
            sp = sk.sketchPoints.add(sk.modelToSketchSpace(world_pt))
            sk_pts_on_circle.append(sp)
            _register_meeting_point(unit_pt, sp)

        first_curve = None
        if split_arcs and len(angles) >= 2:
            m = len(angles)
            arcs = sk.sketchCurves.sketchArcs
            for k in range(m):
                theta_start = angles[k]
                theta_end = angles[k + 1] if k + 1 < m else (angles[0] + 2.0 * math.pi)
                theta_mid = 0.5 * (theta_start + theta_end)

                sp_start = sk_pts_on_circle[k]
                sp_end = sk_pts_on_circle[(k + 1) % m]
                p_mid_world = _pt_on_circle(center, radius, u, v, theta_mid)
                p_mid_sk = sk.modelToSketchSpace(p_mid_world)

                arc = arcs.addByThreePoints(sp_start, p_mid_sk, sp_end)
                if first_curve is None:
                    first_curve = arc
        else:
            c_sk = sk.modelToSketchSpace(center)
            first_curve = sk.sketchCurves.sketchCircles.addByCenterRadius(c_sk, radius)

        sk.isComputeDeferred = False

        if create_pipes and first_curve is not None:
            chain_opt = (
                adsk.fusion.ChainedCurveOptions.connectedChainedCurves
                if split_arcs
                else adsk.fusion.ChainedCurveOptions.noChainedCurves
            )
            path = adsk.fusion.Path.create(first_curve, chain_opt)
            pipe_in = pipes.createInput(
                path, adsk.fusion.FeatureOperations.NewBodyFeatureOperation
            )
            pipe_in.sectionSize = adsk.core.ValueInput.createByReal(pipe_diameter)
            pipe_feat = pipes.add(pipe_in)
            pipe_feat.bodies.item(0).name = f'GreatCircle_{idx + 1}_Pipe'

    ref_sketch.isVisible = False

    if create_points:
        cpoints = comp.constructionPoints
        for pt_idx, sp in enumerate(meeting_sketch_points):
            pt_in = cpoints.createInput()
            pt_in.setByPoint(sp)
            cp = cpoints.add(pt_in)
            cp.name = f'MeetingPoint_{pt_idx + 1}'


# ---------------------------------------------------------------------------
# UI Command & Event Handlers
# ---------------------------------------------------------------------------

def _get_selected_mode_and_count(inputs):
    mode_dd = adsk.core.DropDownCommandInput.cast(inputs.itemById('modeDropdown'))
    is_coaxial = mode_dd.selectedItem.index == 1
    if is_coaxial:
        spinner = adsk.core.IntegerSpinnerCommandInput.cast(
            inputs.itemById('coaxialCountSpinner')
        )
        return MODE_COAXIAL, spinner.value

    poly_dd = adsk.core.DropDownCommandInput.cast(
        inputs.itemById('polyhedralCountDropdown')
    )
    valid_counts = [2, 3, 4, 6]
    idx = poly_dd.selectedItem.index
    return MODE_POLYHEDRAL, valid_counts[idx]


def _update_info_box(inputs, design):
    info_box = adsk.core.TextBoxCommandInput.cast(inputs.itemById('infoBox'))
    radius_in = adsk.core.ValueCommandInput.cast(inputs.itemById('radiusInput'))
    if not info_box or not radius_in:
        return

    try:
        mode, count = _get_selected_mode_and_count(inputs)
        radius_cm = radius_in.value
        if radius_cm <= 0:
            info_box.text = 'Radius must be greater than 0.'
            return

        summary = summarize_geometry(mode, count, radius_cm)
        units_mgr = design.unitsManager
        arc_len_str = units_mgr.formatInternalValue(
            summary['arc_len_cm'], units_mgr.defaultLengthUnits, True
        )

        if mode == MODE_POLYHEDRAL:
            constraint_note = (
                'Note: On a sphere, only n in {2, 3, 4, 6} form non-coaxial '
                'networks where every adjacent intersection arc has equal length.'
            )
        else:
            constraint_note = (
                'Note: Coaxial meridians meet only at 2 antipodal poles, '
                'so any n >= 2 gives equal 180 deg arcs.'
            )

        info_box.text = (
            f"Arrangement: {summary['name']}\n"
            f"Great Circles (n): {summary['n_circles']}  |  "
            f"Meeting Points: {summary['meeting_points']}  |  "
            f"Equal Arcs: {summary['arc_segments']}\n"
            f"Equal Arc Angle: {summary['arc_deg']:.4f} deg  |  "
            f"Equal Arc Length: {arc_len_str}\n"
            f"{constraint_note}"
        )
    except Exception:
        info_box.text = 'Adjust inputs to compute equal-arc spherical metrics.'


def _read_inputs(inputs):
    mode, count = _get_selected_mode_and_count(inputs)
    radius = adsk.core.ValueCommandInput.cast(inputs.itemById('radiusInput')).value
    cx = adsk.core.ValueCommandInput.cast(inputs.itemById('centerXInput')).value
    cy = adsk.core.ValueCommandInput.cast(inputs.itemById('centerYInput')).value
    cz = adsk.core.ValueCommandInput.cast(inputs.itemById('centerZInput')).value

    split_arcs = adsk.core.BoolValueCommandInput.cast(
        inputs.itemById('splitArcsCheck')
    ).value
    create_points = adsk.core.BoolValueCommandInput.cast(
        inputs.itemById('createPointsCheck')
    ).value
    create_sphere = adsk.core.BoolValueCommandInput.cast(
        inputs.itemById('createSphereCheck')
    ).value
    create_pipes = adsk.core.BoolValueCommandInput.cast(
        inputs.itemById('createPipesCheck')
    ).value
    pipe_diameter = adsk.core.ValueCommandInput.cast(
        inputs.itemById('pipeDiameterInput')
    ).value

    return {
        'mode': mode,
        'count': count,
        'center': adsk.core.Point3D.create(cx, cy, cz),
        'radius': radius,
        'split_arcs': split_arcs,
        'create_points': create_points,
        'create_sphere': create_sphere,
        'create_pipes': create_pipes,
        'pipe_diameter': pipe_diameter,
    }


class GreatCirclesInputChangedHandler(adsk.core.InputChangedEventHandler):
    def __init__(self, design):
        super().__init__()
        self._design = design

    def notify(self, args):
        try:
            event_args = adsk.core.InputChangedEventArgs.cast(args)
            inputs = event_args.inputs
            changed = event_args.input

            if changed.id == 'modeDropdown':
                is_coaxial = (
                    adsk.core.DropDownCommandInput.cast(changed).selectedItem.index == 1
                )
                inputs.itemById('polyhedralCountDropdown').isVisible = not is_coaxial
                inputs.itemById('coaxialCountSpinner').isVisible = is_coaxial

            if changed.id == 'createPipesCheck':
                show_pipe = adsk.core.BoolValueCommandInput.cast(changed).value
                inputs.itemById('pipeDiameterInput').isVisible = show_pipe

            _update_info_box(inputs, self._design)
        except Exception:
            app = adsk.core.Application.get()
            if app and app.userInterface:
                app.userInterface.messageBox(
                    f'Input update failed:\n{traceback.format_exc()}'
                )


class GreatCirclesValidateHandler(adsk.core.ValidateInputsEventHandler):
    def notify(self, args):
        try:
            event_args = adsk.core.ValidateInputsEventArgs.cast(args)
            inputs = event_args.inputs

            radius = adsk.core.ValueCommandInput.cast(
                inputs.itemById('radiusInput')
            ).value
            if radius <= 1e-4:
                event_args.areInputsValid = False
                return

            create_pipes = adsk.core.BoolValueCommandInput.cast(
                inputs.itemById('createPipesCheck')
            ).value
            if create_pipes:
                pipe_dia = adsk.core.ValueCommandInput.cast(
                    inputs.itemById('pipeDiameterInput')
                ).value
                if pipe_dia <= 1e-4 or pipe_dia >= 2.0 * radius:
                    event_args.areInputsValid = False
                    return

            event_args.areInputsValid = True
        except Exception:
            args.areInputsValid = False


class GreatCirclesExecutePreviewHandler(adsk.core.CommandEventHandler):
    def __init__(self, design):
        super().__init__()
        self._design = design

    def notify(self, args):
        try:
            event_args = adsk.core.CommandEventArgs.cast(args)
            params = _read_inputs(event_args.command.commandInputs)
            build_great_circles(self._design, **params)
            event_args.isValidResult = True
        except Exception:
            app = adsk.core.Application.get()
            if app and app.userInterface:
                app.userInterface.messageBox(
                    f'Preview failed:\n{traceback.format_exc()}'
                )


class GreatCirclesExecuteHandler(adsk.core.CommandEventHandler):
    def __init__(self, design):
        super().__init__()
        self._design = design

    def notify(self, args):
        try:
            event_args = adsk.core.CommandEventArgs.cast(args)
            params = _read_inputs(event_args.command.commandInputs)
            build_great_circles(self._design, **params)
        except Exception:
            app = adsk.core.Application.get()
            if app and app.userInterface:
                app.userInterface.messageBox(
                    f'Execution failed:\n{traceback.format_exc()}'
                )


class GreatCirclesDestroyHandler(adsk.core.CommandEventHandler):
    def notify(self, args):
        try:
            adsk.terminate()
        except Exception:
            pass


class GreatCirclesCommandCreatedHandler(adsk.core.CommandCreatedEventHandler):
    def __init__(self, design):
        super().__init__()
        self._design = design

    def notify(self, args):
        try:
            cmd = adsk.core.Command.cast(args.command)
            cmd.setDialogInitialSize(440, 560)
            inputs = cmd.commandInputs
            length_units = self._design.unitsManager.defaultLengthUnits

            # Group 1: Great-Circle Constraint & Count
            grp_circles = inputs.addGroupCommandInput(
                'circlesGroup', 'Great Circles & Equal-Arc Constraint'
            )
            grp_circles.isExpanded = True
            c_inputs = grp_circles.children

            mode_dd = c_inputs.addDropDownCommandInput(
                'modeDropdown',
                'Constraint Mode',
                adsk.core.DropDownStyles.TextListDropDownStyle,
            )
            mode_dd.listItems.add('Equal-Arc Polyhedral Network (All Arcs Equal)', True)
            mode_dd.listItems.add('Coaxial Meridian Pencil (Shared Axis, 180 deg)', False)

            poly_dd = c_inputs.addDropDownCommandInput(
                'polyhedralCountDropdown',
                'Number of Circles (n)',
                adsk.core.DropDownStyles.TextListDropDownStyle,
            )
            for n_val in (2, 3, 4, 6):
                poly_dd.listItems.add(
                    POLYHEDRAL_SPECS[n_val]['label'],
                    n_val == 3,
                )

            coaxial_spin = c_inputs.addIntegerSpinnerCommandInput(
                'coaxialCountSpinner', 'Number of Circles (n)', 2, 72, 1, 6
            )
            coaxial_spin.isVisible = False

            info_box = c_inputs.addTextBoxCommandInput(
                'infoBox', 'Constraint Summary', '', 6, True
            )
            info_box.isFullWidth = True

            # Group 2: Sphere Geometry
            grp_sphere = inputs.addGroupCommandInput('sphereGroup', 'Sphere Geometry')
            grp_sphere.isExpanded = True
            s_inputs = grp_sphere.children

            s_inputs.addValueInput(
                'radiusInput',
                'Sphere Radius',
                length_units,
                adsk.core.ValueInput.createByReal(5.0),
            )
            s_inputs.addValueInput(
                'centerXInput',
                'Center X',
                length_units,
                adsk.core.ValueInput.createByReal(0.0),
            )
            s_inputs.addValueInput(
                'centerYInput',
                'Center Y',
                length_units,
                adsk.core.ValueInput.createByReal(0.0),
            )
            s_inputs.addValueInput(
                'centerZInput',
                'Center Z',
                length_units,
                adsk.core.ValueInput.createByReal(0.0),
            )

            # Group 3: Output Options
            grp_out = inputs.addGroupCommandInput('outputGroup', 'Output Options')
            grp_out.isExpanded = True
            o_inputs = grp_out.children

            o_inputs.addBoolValueInput(
                'splitArcsCheck', 'Split Circles into Equal Arcs at Intersections', True, '', True
            )
            o_inputs.addBoolValueInput(
                'createPointsCheck', 'Create Construction Points at Meeting Points', True, '', True
            )
            o_inputs.addBoolValueInput(
                'createSphereCheck', 'Create Reference Sphere Body', True, '', True
            )
            o_inputs.addBoolValueInput(
                'createPipesCheck', 'Create Solid Pipes Along Great Circles', True, '', False
            )
            pipe_dia = o_inputs.addValueInput(
                'pipeDiameterInput',
                'Pipe Diameter',
                length_units,
                adsk.core.ValueInput.createByReal(0.2),
            )
            pipe_dia.isVisible = False

            _update_info_box(inputs, self._design)

            on_changed = GreatCirclesInputChangedHandler(self._design)
            cmd.inputChanged.add(on_changed)
            _handlers.append(on_changed)

            on_validate = GreatCirclesValidateHandler()
            cmd.validateInputs.add(on_validate)
            _handlers.append(on_validate)

            on_preview = GreatCirclesExecutePreviewHandler(self._design)
            cmd.executePreview.add(on_preview)
            _handlers.append(on_preview)

            on_execute = GreatCirclesExecuteHandler(self._design)
            cmd.execute.add(on_execute)
            _handlers.append(on_execute)

            on_destroy = GreatCirclesDestroyHandler()
            cmd.destroy.add(on_destroy)
            _handlers.append(on_destroy)

        except Exception:
            app = adsk.core.Application.get()
            if app and app.userInterface:
                app.userInterface.messageBox(
                    f'Command UI creation failed:\n{traceback.format_exc()}'
                )


def run(context):
    ui = None
    try:
        app = adsk.core.Application.get()
        ui = app.userInterface
        design = adsk.fusion.Design.cast(app.activeProduct)
        if not design:
            ui.messageBox(
                'Please open or activate a Fusion 360 Design workspace before running this script.'
            )
            return

        cmd_def = ui.commandDefinitions.itemById(CMD_ID)
        if cmd_def:
            cmd_def.deleteMe()

        cmd_def = ui.commandDefinitions.addButtonDefinition(CMD_ID, CMD_NAME, CMD_DESC)
        on_created = GreatCirclesCommandCreatedHandler(design)
        cmd_def.commandCreated.add(on_created)
        _handlers.append(on_created)

        cmd_def.execute()
        adsk.autoTerminate(False)

    except Exception:
        if ui:
            ui.messageBox(f'Failed:\n{traceback.format_exc()}')


def stop(context):
    try:
        app = adsk.core.Application.get()
        ui = app.userInterface
        cmd_def = ui.commandDefinitions.itemById(CMD_ID)
        if cmd_def:
            cmd_def.deleteMe()
    except Exception:
        pass
