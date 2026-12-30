"""Fusion 360 Script: Great Circles on a Sphere (Integer-Multiple Arcs & Polyhedral Grids).

Generates great circles sharing the same sphere center and radius, allowing:
- Selecting the number of great circles (n) directly from a dropdown where classic
  polyhedral shapes (Orthogonal Dihedron, Octahedral Grid, Cuboctahedral Grid,
  Icosidodecahedron) are explicitly named.
- Controlling max_splits (max number of integers splitting an arc) and max_int
  (max integer size for an arc, default 7) with strictly unequal integer splits
  and non-coaxial 3-circle integer triangles listed in ascending order of n.
"""

import itertools
import math
import traceback
from functools import reduce
import adsk.core
import adsk.fusion

CMD_ID = 'GreatCirclesSphereCmd'
CMD_NAME = 'Great Circles on Sphere'
CMD_DESC = (
    'Generate great circles by circle count (including named polyhedral grids like '
    'Icosidodecahedron) or unequal positive-integer-multiple arcs.'
)

KIND_POLYHEDRAL = 'polyhedral'
KIND_TRIANGLE = 'triangle'
KIND_COAXIAL = 'coaxial'

FILTER_ALL = 'all'
FILTER_UNEQUAL = 'unequal_only'
FILTER_POLYHEDRAL = 'polyhedral_only'

POLYHEDRAL_SPECS = {
    2: {'name': 'Orthogonal Dihedron', 'arc_deg': 180.0},
    3: {'name': 'Octahedral Grid', 'arc_deg': 90.0},
    4: {'name': 'Cuboctahedral Grid', 'arc_deg': 60.0},
    6: {'name': 'Icosidodecahedron', 'arc_deg': 36.0},
}

MAX_UI_CONFIGS = 300
DEFAULT_MAX_INT = 7
DEFAULT_MAX_SPLITS = 7

_handlers = []
_cached_circle_options = []
_cached_configs = []


# ---------------------------------------------------------------------------
# Pure-Math Enumeration & Spherical Geometry Helpers
# ---------------------------------------------------------------------------

def _multi_gcd(nums):
    return reduce(math.gcd, nums)


def _normalize(v):
    """Return unit vector (x, y, z) and ensure canonical hemisphere sign."""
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


def validate_triangle_multipliers(k1, k2, k3, divisions_m, max_int=None):
    """Validate that (k1, k2, k3, M-k1, M-k2, M-k3) are 6 distinct Z+ triangle arcs."""
    for name, val in (('M', divisions_m), ('k1', k1), ('k2', k2), ('k3', k3)):
        if not isinstance(val, int) or val < 1:
            raise ValueError(f'{name} must be a positive integer.')

    if divisions_m < 7:
        raise ValueError('M must be at least 7 to produce 6 distinct positive integer arcs.')

    if k1 >= divisions_m or k2 >= divisions_m or k3 >= divisions_m:
        raise ValueError(f'All multipliers must be < M ({divisions_m}).')

    all_mults = [k1, k2, k3, divisions_m - k1, divisions_m - k2, divisions_m - k3]
    if len(set(all_mults)) != 6:
        raise ValueError('Arc multipliers and complements must never be equal.')

    if max_int is not None and max(all_mults) > max_int:
        raise ValueError(f'Max arc integer {max(all_mults)} exceeds limit {max_int}.')

    if k1 + k2 <= k3 or k2 + k3 <= k1 or k1 + k3 <= k2:
        raise ValueError('Multipliers violate the spherical triangle inequality.')

    if k1 + k2 + k3 >= 2 * divisions_m:
        raise ValueError('Perimeter must be < 2*M.')

    unit_rad = math.pi / divisions_m
    ca = math.cos(k1 * unit_rad)
    cb = math.cos(k2 * unit_rad)
    cc = math.cos(k3 * unit_rad)
    gram = 1.0 + 2.0 * ca * cb * cc - ca * ca - cb * cb - cc * cc
    if gram <= 1e-9:
        raise ValueError('Degenerate spherical triangle.')

    return sorted(all_mults)


def get_available_circle_counts(
    max_splits=DEFAULT_MAX_SPLITS,
    max_int=DEFAULT_MAX_INT,
    filter_mode=FILTER_ALL,
):
    """Return ordered list of selectable n-circle choices with named polyhedral hints."""
    max_splits = max(2, int(max_splits))
    max_int = max(2, int(max_int))
    max_unequal_n = min(max_splits, max_int)

    n_set = set()
    if filter_mode in (FILTER_ALL, FILTER_UNEQUAL):
        for n in range(2, max_unequal_n + 1):
            n_set.add(n)
    if filter_mode in (FILTER_ALL, FILTER_POLYHEDRAL):
        for n in POLYHEDRAL_SPECS:
            if n <= max(max_splits, 6) or filter_mode == FILTER_POLYHEDRAL:
                n_set.add(n)

    ordered_n = sorted(n_set)
    options = []
    if len(ordered_n) > 1:
        options.append({
            'n': None,
            'label': f'All Great Circles (Ascending {ordered_n[0]}..{ordered_n[-1]})',
        })

    for n in ordered_n:
        if n in POLYHEDRAL_SPECS:
            spec = POLYHEDRAL_SPECS[n]
            if filter_mode == FILTER_POLYHEDRAL:
                lbl = f"{n} Circles - {spec['name']} ({spec['arc_deg']:.0f} deg equal arcs)"
            elif n <= max_unequal_n:
                lbl = f"{n} Circles - {spec['name']} ({spec['arc_deg']:.0f} deg) / {n}-Split Unequal"
            else:
                lbl = f"{n} Circles - {spec['name']} ({spec['arc_deg']:.0f} deg)"
        else:
            lbl = f'{n} Circles - {n}-Split Unequal Positive-Integer Arcs'
        options.append({'n': n, 'label': lbl})

    return options


def enumerate_configurations(
    max_splits=DEFAULT_MAX_SPLITS,
    max_int=DEFAULT_MAX_INT,
    filter_mode=FILTER_ALL,
    primitive_only=True,
    target_n=None,
    limit=MAX_UI_CONFIGS,
):
    """Enumerate valid configurations sorted in ascending order of great circles (n)."""
    max_splits = max(2, int(max_splits))
    max_int = max(2, int(max_int))
    max_unequal_n = min(max_splits, max_int)

    candidate_ns = sorted(
        {opt['n'] for opt in get_available_circle_counts(max_splits, max_int, filter_mode) if opt['n'] is not None}
    )
    if target_n is not None:
        candidate_ns = [n for n in candidate_ns if n == target_n]

    # Pre-enumerate non-coaxial 3-circle integer triangles when n=3 is included
    triangle_items = []
    if (
        3 in candidate_ns
        and filter_mode in (FILTER_ALL, FILTER_UNEQUAL)
        and max_splits >= 2
        and max_int >= 7
    ):
        seen_tris = set()
        for div_m in range(7, 2 * max_int + 1):
            pairs = []
            for k in range(1, min(max_int, div_m // 2) + 1):
                comp = div_m - k
                if comp != k and 1 <= comp <= max_int:
                    pairs.append((k, comp))
            if len(pairs) < 3:
                continue
            for p_comb in itertools.combinations(pairs, 3):
                flat = [x for pr in p_comb for x in pr]
                if len(set(flat)) != 6:
                    continue
                if primitive_only and _multi_gcd(flat + [div_m]) != 1:
                    continue
                for a in p_comb[0]:
                    for b in p_comb[1]:
                        for c in p_comb[2]:
                            sides = tuple(sorted((a, b, c)))
                            key = (div_m, sides)
                            if key in seen_tris:
                                continue
                            try:
                                all_mults = validate_triangle_multipliers(
                                    sides[0], sides[1], sides[2], div_m, max_int=max_int
                                )
                            except ValueError:
                                continue
                            seen_tris.add(key)
                            unit_deg = 180.0 / div_m
                            triangle_items.append({
                                'kind': KIND_TRIANGLE,
                                'name': f'Unequal Triangle ({sides[0]}, {sides[1]}, {sides[2]})',
                                'n_circles': 3,
                                'divisions_m': div_m,
                                'sides': sides,
                                'multipliers': tuple(all_mults),
                                'unit_deg': unit_deg,
                                'label': (
                                    f'n=3 [Triangle] {sides[0]}+{sides[1]}+{sides[2]} '
                                    f'| arcs {all_mults} x {unit_deg:.1f}deg (M={div_m})'
                                ),
                            })
        triangle_items.sort(key=lambda it: (it['divisions_m'], it['sides']))

    all_items = []
    counts_by_n = {}

    for n in candidate_ns:
        n_items = []

        if n in POLYHEDRAL_SPECS and filter_mode in (FILTER_ALL, FILTER_POLYHEDRAL):
            spec = POLYHEDRAL_SPECS[n]
            arc_deg = spec['arc_deg']
            n_items.append({
                'kind': KIND_POLYHEDRAL,
                'name': spec['name'],
                'n_circles': n,
                'divisions_m': int(round(180.0 / arc_deg)),
                'sides': None,
                'multipliers': (1,),
                'unit_deg': arc_deg,
                'label': f"n={n} [{spec['name']}] Equal {arc_deg:.0f} deg Polyhedral Grid",
            })

        if n == 3 and triangle_items:
            n_items.extend(triangle_items)

        if filter_mode in (FILTER_ALL, FILTER_UNEQUAL) and 2 <= n <= max_unequal_n:
            for mults in itertools.combinations(range(1, max_int + 1), n):
                if primitive_only and _multi_gcd(mults) != 1:
                    continue
                div_m = sum(mults)
                unit_deg = 180.0 / div_m
                mults_str = ','.join(str(x) for x in mults)
                n_items.append({
                    'kind': KIND_COAXIAL,
                    'name': f'{n}-Split Coaxial Pencil ({mults_str})',
                    'n_circles': n,
                    'divisions_m': div_m,
                    'sides': None,
                    'multipliers': mults,
                    'unit_deg': unit_deg,
                    'label': (
                        f'n={n} [Split {n}] ({mults_str}) '
                        f'x {unit_deg:.2f}deg (sum M={div_m})'
                    ),
                })

        if n_items:
            counts_by_n[n] = len(n_items)
            all_items.extend(n_items)

    total_found = len(all_items)
    was_truncated = total_found > limit
    return all_items[:limit], counts_by_n, total_found, was_truncated


def get_great_circle_normals_from_config(cfg):
    """Return canonical unit normal vectors for an enumerated configuration dict."""
    if cfg['kind'] == KIND_POLYHEDRAL:
        count = cfg['n_circles']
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
            raise ValueError(f'Unsupported polyhedral circle count: {count}')
        return [_normalize(n) for n in raw]

    if cfg['kind'] == KIND_COAXIAL:
        mults = cfg['multipliers']
        div_m = cfg['divisions_m']
        unit_ang = math.pi / div_m
        normals = []
        cum_angle = 0.0
        for step_mult in mults:
            normals.append(_normalize((math.cos(cum_angle), math.sin(cum_angle), 0.0)))
            cum_angle += step_mult * unit_ang
        return normals

    if cfg['kind'] == KIND_TRIANGLE:
        k1, k2, k3 = cfg['sides']
        div_m = cfg['divisions_m']
        validate_triangle_multipliers(k1, k2, k3, div_m)
        unit_rad = math.pi / div_m
        a = k1 * unit_rad
        b = k2 * unit_rad
        c = k3 * unit_rad

        v1 = (1.0, 0.0, 0.0)
        sc = math.sin(c)
        cc = math.cos(c)
        v2 = (cc, sc, 0.0)

        v3x = math.cos(b)
        v3y = (math.cos(a) - cc * v3x) / sc
        v3z_sq = max(0.0, 1.0 - v3x * v3x - v3y * v3y)
        v3 = (v3x, v3y, math.sqrt(v3z_sq))

        raw_normals = [
            _cross(v2, v3),
            _cross(v3, v1),
            _cross(v1, v2),
        ]
        return [_normalize(n) for n in raw_normals]

    raise ValueError(f"Unsupported configuration kind: {cfg['kind']}")


def compute_intersections_and_arcs(normals):
    """Compute unique unit meeting points and ordered arc angles per circle."""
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


def summarize_config(cfg, radius_cm):
    """Return geometry counts, integer multipliers, and arc metrics for UI display."""
    normals = get_great_circle_normals_from_config(cfg)
    unique_pts, per_circle = compute_intersections_and_arcs(normals)
    unit_rad = math.pi / cfg['divisions_m']
    arc_lens = [radius_cm * m * unit_rad for m in cfg['multipliers']]
    return {
        'kind': cfg['kind'],
        'name': cfg['name'],
        'n_circles': cfg['n_circles'],
        'divisions_m': cfg['divisions_m'],
        'multipliers': cfg['multipliers'],
        'unit_deg': cfg['unit_deg'],
        'meeting_points': len(unique_pts),
        'arc_segments': sum(len(c['angles']) for c in per_circle),
        'arc_lens_cm': arc_lens,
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
    cfg,
    center,
    radius,
    split_arcs,
    create_points,
    create_sphere,
    create_pipes,
    pipe_diameter,
):
    """Build the selected great-circle configuration inside a new subcomponent."""
    root = design.rootComponent
    occ = root.occurrences.addNewComponent(adsk.core.Matrix3D.create())
    comp = occ.component
    tag = cfg['name'].replace(' ', '') if cfg['kind'] == KIND_POLYHEDRAL else '_'.join(str(m) for m in cfg['multipliers'])
    comp.name = f"GreatCircles_n{cfg['n_circles']}_{tag}"

    normals = get_great_circle_normals_from_config(cfg)
    unique_unit_pts, per_circle = compute_intersections_and_arcs(normals)

    horiz_plane = _create_horizontal_plane(comp, center.z)
    ref_sketch = comp.sketches.add(horiz_plane)
    ref_sketch.name = 'Ref_Plane_Axes'

    if create_sphere:
        _create_reference_sphere(comp, horiz_plane, center, radius)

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
# UI Enumeration Sync & Event Handlers
# ---------------------------------------------------------------------------

def _get_enumeration_inputs(inputs):
    filter_dd = adsk.core.DropDownCommandInput.cast(inputs.itemById('filterDropdown'))
    filter_modes = [FILTER_ALL, FILTER_UNEQUAL, FILTER_POLYHEDRAL]
    filter_mode = filter_modes[filter_dd.selectedItem.index] if filter_dd else FILTER_ALL

    max_splits = adsk.core.IntegerSpinnerCommandInput.cast(
        inputs.itemById('maxSplitsSpinner')
    ).value
    max_int = adsk.core.IntegerSpinnerCommandInput.cast(
        inputs.itemById('maxIntSpinner')
    ).value
    primitive_only = adsk.core.BoolValueCommandInput.cast(
        inputs.itemById('primitiveOnlyCheck')
    ).value
    return max_splits, max_int, filter_mode, primitive_only


def _refresh_circle_count_dropdown(inputs):
    """Populate the Number of Great Circles dropdown (with named polyhedral shapes)."""
    global _cached_circle_options
    max_splits, max_int, filter_mode, _ = _get_enumeration_inputs(inputs)
    circle_dd = adsk.core.DropDownCommandInput.cast(inputs.itemById('circleCountDropdown'))
    if not circle_dd:
        return

    prev_n = None
    if _cached_circle_options and circle_dd.selectedItem:
        prev_idx = circle_dd.selectedItem.index
        if 0 <= prev_idx < len(_cached_circle_options):
            prev_n = _cached_circle_options[prev_idx]['n']

    options = get_available_circle_counts(max_splits=max_splits, max_int=max_int, filter_mode=filter_mode)
    _cached_circle_options = options

    circle_dd.listItems.clear()
    if not options:
        circle_dd.listItems.add('No circle counts available', True)
        return

    selected_idx = 0
    for i, opt in enumerate(options):
        if opt['n'] == prev_n:
            selected_idx = i
            break

    for i, opt in enumerate(options):
        circle_dd.listItems.add(opt['label'], i == selected_idx)


def _refresh_configurations_ui(inputs):
    """Re-enumerate valid configurations and populate dropdown + ascending list box."""
    global _cached_configs
    max_splits, max_int, filter_mode, primitive_only = _get_enumeration_inputs(inputs)

    target_n = None
    circle_dd = adsk.core.DropDownCommandInput.cast(inputs.itemById('circleCountDropdown'))
    if _cached_circle_options and circle_dd and circle_dd.selectedItem:
        c_idx = circle_dd.selectedItem.index
        if 0 <= c_idx < len(_cached_circle_options):
            target_n = _cached_circle_options[c_idx]['n']

    configs, counts_by_n, total_found, truncated = enumerate_configurations(
        max_splits=max_splits,
        max_int=max_int,
        filter_mode=filter_mode,
        primitive_only=primitive_only,
        target_n=target_n,
        limit=MAX_UI_CONFIGS,
    )
    _cached_configs = configs

    cfg_dd = adsk.core.DropDownCommandInput.cast(inputs.itemById('configDropdown'))
    list_box = adsk.core.TextBoxCommandInput.cast(inputs.itemById('configListBox'))
    if not cfg_dd or not list_box:
        return

    prev_idx = cfg_dd.selectedItem.index if cfg_dd.selectedItem else 0
    cfg_dd.listItems.clear()

    if not configs:
        cfg_dd.listItems.add('No valid configurations for current bounds', True)
        list_box.text = (
            f'0 configurations found for max_splits={max_splits}, max_int={max_int}.\n'
            'Adjust Max Integer Size or Filter Mode.'
        )
        return

    target_idx = min(max(prev_idx, 0), len(configs) - 1)
    lines = []
    counts_summary = ', '.join(f'n={n}:{cnt}' for n, cnt in sorted(counts_by_n.items()))
    header = (
        f'Possible Configurations (Ascending Great Circles | {counts_summary} | '
        f'Total: {total_found}' + (f', showing first {MAX_UI_CONFIGS}' if truncated else '') + '):'
    )
    lines.append(header)

    for i, cfg in enumerate(configs):
        cfg_dd.listItems.add(cfg['label'], i == target_idx)
        lines.append(f"{i + 1}. {cfg['label']}")

    list_box.text = '\n'.join(lines)


def _update_info_box(inputs, design):
    info_box = adsk.core.TextBoxCommandInput.cast(inputs.itemById('infoBox'))
    radius_in = adsk.core.ValueCommandInput.cast(inputs.itemById('radiusInput'))
    cfg_dd = adsk.core.DropDownCommandInput.cast(inputs.itemById('configDropdown'))
    if not info_box or not radius_in or not cfg_dd:
        return

    try:
        if not _cached_configs:
            info_box.text = 'No valid configuration selected.'
            return

        idx = cfg_dd.selectedItem.index if cfg_dd.selectedItem else 0
        idx = min(max(idx, 0), len(_cached_configs) - 1)
        cfg = _cached_configs[idx]
        radius_cm = radius_in.value
        if radius_cm <= 0:
            info_box.text = 'Radius must be greater than 0.'
            return

        summary = summarize_config(cfg, radius_cm)
        units_mgr = design.unitsManager
        mults_str = ', '.join(str(m) for m in summary['multipliers'])
        degs_str = ', '.join(
            f"{m * summary['unit_deg']:.2f} deg" for m in summary['multipliers']
        )
        lens_str = ', '.join(
            units_mgr.formatInternalValue(l_cm, units_mgr.defaultLengthUnits, True)
            for l_cm in summary['arc_lens_cm']
        )

        if summary['kind'] == KIND_POLYHEDRAL:
            kind_desc = f"{summary['name']} (Equal Polyhedral Grid)"
        elif summary['kind'] == KIND_TRIANGLE:
            kind_desc = f"{summary['name']} (Non-Coaxial Unequal Arcs)"
        else:
            kind_desc = f"{summary['name']} (Unequal Coaxial Sectors)"

        info_box.text = (
            f"Shape / Config: {kind_desc}\n"
            f"Great Circles (n): {summary['n_circles']}  |  "
            f"Meeting Points: {summary['meeting_points']}  |  "
            f"Total Arcs: {summary['arc_segments']}\n"
            f"Arc Integer Multipliers: [{mults_str}]  |  Unit: {summary['unit_deg']:.2f} deg\n"
            f"Angles: {degs_str}\n"
            f"Arc Lengths: {lens_str}"
        )
    except Exception:
        info_box.text = 'Select a configuration to view spherical arc metrics.'


def _read_inputs(inputs):
    cfg_dd = adsk.core.DropDownCommandInput.cast(inputs.itemById('configDropdown'))
    if not _cached_configs or not cfg_dd or not cfg_dd.selectedItem:
        raise ValueError('No valid great-circle configuration available.')

    idx = min(max(cfg_dd.selectedItem.index, 0), len(_cached_configs) - 1)
    cfg = _cached_configs[idx]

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
        'cfg': cfg,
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

            if changed.id in ('filterDropdown', 'maxSplitsSpinner', 'maxIntSpinner'):
                _refresh_circle_count_dropdown(inputs)
                _refresh_configurations_ui(inputs)
            elif changed.id in ('circleCountDropdown', 'primitiveOnlyCheck'):
                _refresh_configurations_ui(inputs)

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

            if not _cached_configs:
                event_args.areInputsValid = False
                return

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
            cmd.setDialogInitialSize(540, 760)
            inputs = cmd.commandInputs
            length_units = self._design.unitsManager.defaultLengthUnits

            # Group 1: Circle Count Selector, Split Constraints & Ascending Configurations
            grp_circles = inputs.addGroupCommandInput(
                'circlesGroup', 'Great Circles, Named Shapes & Integer Splits'
            )
            grp_circles.isExpanded = True
            c_inputs = grp_circles.children

            c_inputs.addIntegerSpinnerCommandInput(
                'maxSplitsSpinner',
                'Max Integers Splitting an Arc',
                2,
                20,
                1,
                DEFAULT_MAX_SPLITS,
            )
            c_inputs.addIntegerSpinnerCommandInput(
                'maxIntSpinner',
                'Max Integer Size per Arc',
                2,
                24,
                1,
                DEFAULT_MAX_INT,
            )

            filter_dd = c_inputs.addDropDownCommandInput(
                'filterDropdown',
                'Arrangement Type',
                adsk.core.DropDownStyles.TextListDropDownStyle,
            )
            filter_dd.listItems.add('All (Polyhedral Grids + Unequal Splits)', True)
            filter_dd.listItems.add('Unequal Positive-Integer Arcs Only', False)
            filter_dd.listItems.add('Named Polyhedral Grids Only', False)

            c_inputs.addDropDownCommandInput(
                'circleCountDropdown',
                'Number of Great Circles (n)',
                adsk.core.DropDownStyles.TextListDropDownStyle,
            )

            c_inputs.addBoolValueInput(
                'primitiveOnlyCheck', 'Primitive Ratios Only (gcd = 1)', True, '', True
            )

            c_inputs.addDropDownCommandInput(
                'configDropdown',
                'Select Configuration (Ascending)',
                adsk.core.DropDownStyles.TextListDropDownStyle,
            )

            list_box = c_inputs.addTextBoxCommandInput(
                'configListBox', 'All Possible Configurations', '', 10, True
            )
            list_box.isFullWidth = True

            info_box = c_inputs.addTextBoxCommandInput(
                'infoBox', 'Selected Configuration Metrics', '', 6, True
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
                'splitArcsCheck', 'Split Circles at Intersections', True, '', True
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

            _refresh_circle_count_dropdown(inputs)
            _refresh_configurations_ui(inputs)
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
