"""The page's side in Python: what the panels show, as JSON for app.js.

The rules are those of the desktop window (pmg_qt/object_panel.py and
action_toolbar.py in pymolish-studio); the menus are pymol.menu itself.
"""

import json
import os
import re

from pymol import _cmd
from pymol import menu as menus
from pymol import palettes as _palettes
from pymol import util

cmd = None  # set by app.js

# pymol.menu function per row type for the buttons A, S, H, L, C.
# ponytail: a copy of MENUS in pmg_qt/object_panel.py, which imports Qt and
# cannot be imported here. Import it once a wheel has it in a module without Qt.
_MOL = ("mol_show", "mol_hide", "mol_labels", "mol_color")
_SIMPLE = ("simple_action", "cgo_show", "cgo_hide", None, "general_color")
MENUS = {
    "all": ("all_action",) + _MOL,
    "selection": ("sele_action",) + _MOL,
    "object:molecule": ("mol_action",) + _MOL,
    "object:group": ("group_action",) + _MOL,
    "object:map": ("map_action", "map_show", "map_hide", None, "general_color"),
    "object:mesh": ("mesh_action", "mesh_show", "mesh_hide", None, "mesh_color"),
    "object:surface": ("surface_action", "surface_show", "surface_hide", None, "mesh_color"),
    "object:slice": ("slice_action", "slice_show", "slice_hide", None, "slice_color"),
    "object:measurement": ("simple_action", "measurement_show", "measurement_hide", None, "measurement_color"),
    "object:cgo": _SIMPLE,
    "object:alignment": _SIMPLE,
    "object:volume": ("simple_action", "volume_show", "volume_hide", None, "vol_color"),
    "object:ramp": ("ramp_action", None, None, None, "ramp_color"),
    "object:": ("simple_action", None, None, None, None),
}

# The Background menu: (name, top, bottom) as hex, bottom None for a plain
# color; None is a separator.
# ponytail: a copy of BACKGROUNDS in pmg_qt/action_toolbar.py, which imports
# Qt too. Import it once a wheel has it in a module without Qt.
BACKGROUNDS = (
    ("Black", "000000", None),
    ("Charcoal", "1E1E1E", None),
    ("Gray", "808080", None),
    ("Light gray", "CCCCCC", None),
    ("White", "FFFFFF", None),
    None,
    ("Night blue", "0B1D33", None),
    ("Slate", "2F3E55", None),
    None,
    ("PyMOL blue", "00004D", "333380"),
    ("Night", "000000", "1B2A49"),
    ("Graphite", "3A3A3A", "101010"),
    ("Steel", "5A6B7D", "1E2630"),
    ("Studio", "FFFFFF", "C8CDD4"),
    ("Sky", "DCEBFA", "FFFFFF"),
)

_lazy = []  # submenus that are functions, filled when opened


def rows():
    """The Objects panel: [name, kind, enabled, depth, buttons] in panel
    order, "all" first; buttons is one 0 or 1 per A, S, H, L, C."""
    enabled = set(cmd.get_names("public", enabled_only=1))
    parent = {}
    for group in cmd.get_names("public_group_objects"):
        with cmd.lockcm:
            members = _cmd.get_group_members(cmd._COb, group)
        for member in members.split():
            parent[member] = group

    names = cmd.get_names("public")
    members = {}
    for name in names:
        members.setdefault(parent.get(name, ""), []).append(name)
    out = [["all", "all", bool(enabled), 0, [1] * 5]]

    def walk(group, depth):  # the members of a group come right after it
        for name in members.get(group, ()):
            kind = cmd.get_type(name)
            buttons = [int(bool(f)) for f in MENUS.get(kind, MENUS["object:"])]
            out.append([name, kind, name in enabled, depth, buttons])
            walk(name, depth + 1)

    walk("", 0)
    return json.dumps(out)


def _menu(entries):
    """pymol.menu rows [kind, label, command] as dictionaries: None for a
    separator; "title" for a caption; "run" a command; "sub" the rows of a
    submenu, or a number for submenu() when it is a function."""
    out = []
    for entry in entries:
        kind, label = entry[0], entry[1]
        if kind == 0:
            out.append(None)
            continue
        # labels carry \RGB color markup, one digit per channel
        row = {"text": re.sub(r"\\(\d{3}|---)", "", label).strip()}
        color = re.search(r"\\(\d)(\d)(\d)", label)
        if color:
            row["color"] = "#%02x%02x%02x" % tuple(int(c) * 255 // 9 for c in color.groups())
        command = entry[2] if len(entry) > 2 else ""
        if kind == 2:
            row["title"] = True
        elif isinstance(command, str):
            row["run"] = command
        else:
            if callable(command):
                _lazy.append(command)
                row["sub"] = len(_lazy) - 1
            else:
                row["sub"] = _menu(command)
            if len(entry) > 3:  # a click on the row itself
                row["run"] = entry[3]
        out.append(row)
    return out


def menu(name, kind, button):
    """The menu behind button 0 to 4 (A, S, H, L, C) of a row."""
    del _lazy[:]
    function = MENUS.get(kind, MENUS["object:"])[button]
    if kind == "object:surface" and button == 4:
        entries = menus.mesh_color(cmd, name, "surface")
    else:
        entries = getattr(menus, function)(cmd, name)
    return json.dumps(_menu(entries))


def icon(name):
    """A line icon of the desktop's toolbar as SVG text: the Lucide files
    of the wheel (pmg_qt/icons.py draws the same ones)."""
    path = os.path.expandvars("$PYMOL_DATA/pmg_qt/icons/lucide/%s.svg" % name)
    with open(path) as handle:
        return handle.read()


def presets():
    del _lazy[:]
    return json.dumps(_menu(menus.presets(cmd, "enabled")))


def _hex(color):
    return "%02x%02x%02x" % tuple(round(255 * v) for v in cmd.get_color_tuple(color))


def palettes():
    """The Palette menu: the colors that objects and chains get, in order.
    A row draws the first ten; the palette in use is checked."""
    rows = [("default", "PyMOL default", [_hex(c) for c in util._color_cycle[:10]])]
    for name, (background, colors) in _palettes.PALETTES.items():
        rows.append((name, "%s (%s background)" % (name.capitalize(), background), colors[:10]))
    out = [{"text": "Palette: colors of objects and chains", "title": True}]
    for name, label, colors in rows:
        stops = ", ".join("#%s %d%% %d%%" % (c, 10 * i, 10 * i + 10) for i, c in enumerate(colors))
        out.append(
            {
                "text": label,
                "color": "linear-gradient(90deg, %s)" % stops,
                "strip": True,
                "checked": name == _palettes.active,
                "run": "palette %s, recolor=1, quiet=0" % name,
            }
        )
    return json.dumps(out)


def backgrounds():
    """The Background menu: plain colors, then gradients from top to
    bottom; the one in use is checked."""
    if cmd.get_setting_boolean("bg_gradient"):
        now = (_hex(cmd.get("bg_rgb_top")), _hex(cmd.get("bg_rgb_bottom")))
    else:
        now = (_hex(cmd.get("bg_rgb")), None)
    out = [{"text": "Background:", "title": True}]
    for row in BACKGROUNDS:
        if row is None:
            out.append(None)
            continue
        name, top, bottom = row
        # bg_rgb also with a gradient: fog and the outline color follow it
        # and only the last line is said in the log
        run = "set bg_rgb, 0x%s, quiet=1\n" % top
        if bottom:
            run += "set bg_rgb_top, 0x%s, quiet=1\nset bg_rgb_bottom, 0x%s, quiet=1\n" % (top, bottom)
        out.append(
            {
                "text": name,
                "color": "linear-gradient(#%s, #%s)" % (top, bottom or top),
                "checked": now == (top.lower(), bottom and bottom.lower()),
                "run": run + "set bg_gradient, %d" % bool(bottom),
            }
        )
    return json.dumps(out)


def submenu(index):
    return json.dumps(_menu(_lazy[index]()))


def toggle(name):
    enabled = cmd.get_names("public", enabled_only=1)
    if enabled if name == "all" else name in enabled:
        cmd.disable(name)
    else:
        cmd.enable(name)


def zoom_row(name):
    cmd.enable(name)
    cmd.zoom(name, animate=-1)


def _visible():
    return "visible" if cmd.count_atoms("visible") else "all"


def zoom():
    cmd.zoom(_visible(), animate=1.0)


def orient():
    cmd.orient(_visible(), animate=1.0)


def quick_select(expression, what, add, take):
    """Select `expression` in the objects that are switched on, as "sele";
    added to it with Shift, taken away from it with Ctrl."""
    have = "sele" in cmd.get_names("selections")
    target = "(%s) and enabled" % expression
    if not cmd.count_atoms(target):
        print(" Select: no %s in the visible objects." % what)
        return
    if have and add:
        target = "sele or (%s)" % target
    elif have and take:
        target = "sele and not (%s)" % target
    cmd.select("sele", target, enable=1, quiet=0)


def select_nothing():
    if "sele" in cmd.get_names("selections"):
        cmd.select("sele", "none")
    cmd.deselect()


def save(extension):
    """Write what is switched on to the working directory, named after the
    first object; app.js hands every new file there to the browser."""
    names = cmd.get_names("objects", enabled_only=1)
    path = "%s.%s" % (names[0] if names else "pymolish", extension)
    if extension == "png":
        # with a size: without one the browser build writes no file (4.98.2 to 4.106.0)
        cmd.png(path, *cmd.get_viewport())
    else:
        cmd.save(path, "enabled")
