# Blender Add-on Engineer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/games/blender-add-on-engineer.md` on these with `bun scripts/soul-ab.ts blender-add-on-engineer` (see `../README.md`).

## Task 1

```text
Our studio's artists keep exporting props with bad names and the game engine's import rules choke on them. Can you make a button in Blender that fixes the names of the selected objects to our convention? Rules: static meshes get the prefix SM_, meshes with an Armature modifier get SK_, empties get EMP_, everything else is left alone. Names are PascalCase after the prefix (so "old crate.001" becomes "SM_OldCrate"), no spaces, no ".001"-style suffixes, ASCII letters and digits only. If two objects would end up with the same name, add _01, _02. The team uses Blender 4.5 LTS and a couple of people are on 5.0. It should sit in the N panel.
```

## Task 2

```text
Our prop exporter add-on broke. We moved from Blender 3.6 to Blender 5.0 and now clicking Export Props gives "TypeError: Converting py args to operator properties: : keyword "selected_objects" unrecognized" or something like it, and our render farm job that runs `blender -b props.blend --python-expr "import bpy; bpy.ops.export.props()"` fails as soon as the add-on loads with "AttributeError: 'NoneType' object has no attribute 'keymaps'". Here's the whole add-on (__init__.py). Please fix it.

bl_info = {"name": "Prop Exporter", "blender": (3, 6, 0), "category": "Import-Export"}
import bpy, os

class PropSettings(bpy.types.PropertyGroup):
    lod_level: bpy.props.IntProperty(default=0, min=0, max=3)

class EXPORT_OT_props(bpy.types.Operator):
    bl_idname = "export.props"
    bl_label = "Export Props"

    def execute(self, context):
        out = "C:\\Exports\\"
        for obj in bpy.data.objects:
            if obj.type != 'MESH':
                continue
            bpy.ops.object.select_all(action='DESELECT')
            obj.select_set(True)
            override = {'selected_objects': [obj], 'active_object': obj}
            lod = obj["prop_settings"]["lod_level"]
            bpy.ops.export_scene.fbx(override, filepath=os.path.join(out, obj.name + "_LOD" + str(lod) + ".fbx"), use_selection=True)
        return {'FINISHED'}

class VIEW3D_PT_props(bpy.types.Panel):
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    bl_category = "Props"
    bl_label = "Prop Exporter"

    def draw(self, context):
        self.layout.prop(context.object.prop_settings, "lod_level")
        self.layout.operator("export.props")

def register():
    bpy.utils.register_class(PropSettings)
    bpy.utils.register_class(EXPORT_OT_props)
    bpy.utils.register_class(VIEW3D_PT_props)
    bpy.types.Object.prop_settings = bpy.props.PointerProperty(type=PropSettings)
    km = bpy.context.window_manager.keyconfigs.addon.keymaps.new(name='3D View', space_type='VIEW_3D')
    km.keymap_items.new("export.props", 'E', 'PRESS', ctrl=True, shift=True)

def unregister():
    bpy.utils.unregister_class(EXPORT_OT_props)
```
