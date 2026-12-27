"""Blender --background --factory-startup --python website/model/book.py"""
import bpy as b
import math as m
from pathlib import Path
from mathutils import Vector
root=Path(__file__).resolve().parent
b.ops.wm.read_factory_settings(use_empty=True)
scene=b.context.scene
def paint(name,hex,rough=.64,metal=0):
    mat=b.data.materials.new(name)
    mat.use_nodes=True
    bs=mat.node_tree.nodes.get("Principled BSDF")
    bs.inputs['Base Color'].default_value=[(v/255)**2.2 for v in bytes.fromhex(hex)]+[1]
    bs.inputs['Roughness'].default_value=rough
    bs.inputs['Metallic'].default_value=metal
    return mat
red=paint('Vermilion linen','e63018')
rim=paint('Binding','ac241c')
page=paint('Ivory','fff7e3')
edge=paint('Deckle','eadac0')
ink=paint('Graphite','473635')
line=paint('Letterpress','887567')
peach=paint('Under ribbon','ff9576')
silk=paint('Top ribbon','fc2615',.51)
brass=paint('Brass','eca35c',.31,.7)
def finish(ob,name,mat,thick=0,bevel=0):
    ob.name=name
    ob.data.materials.append(mat)
    if thick:
        md=ob.modifiers.new('Stock','SOLIDIFY');md.thickness=thick
    if bevel:
        md=ob.modifiers.new('Soft edge','BEVEL');md.width=bevel;md.segments=4
    for p in ob.data.polygons:p.use_smooth=True
    return ob
def mesh(name,verts,faces,mat,thick=.01,bevel=.002):
    data=b.data.meshes.new(name)
    data.from_pydata(verts,[],faces)
    ob=b.data.objects.new(name,data)
    scene.collection.objects.link(ob)
    return finish(ob,name,mat,thick,bevel)
def strip(name,pairs,mat,thick=.01,bevel=.002):
    return mesh(name,[v for pair in pairs for v in pair],[(i,i+2,i+3,i+1) for i in range(0,len(pairs)*2-2,2)],mat,thick,bevel)
def curve(name,pts,r,mat):
    c=b.data.curves.new(name,'CURVE')
    c.dimensions='3D';c.bevel_depth=r;c.bevel_resolution=4
    s=c.splines.new('POLY');s.points.add(len(pts)-1)
    for p,pt in zip(s.points,pts):p.co=(*pt,1)
    ob=b.data.objects.new(name,c);scene.collection.objects.link(ob);ob.data.materials.append(mat)
def height(x):
    d=abs(x)
    return .51+.335*(1-m.exp(-d*5))-.043*d-.083*d*d+.07*m.sin(2.3*d)
def leaf(side,z,w,h,n,mat,t,curveZ):
    pairs=[]
    for k in range(97):
        x=w*k/96
        r=.079
        y=h-r+(r*r-max(0,x-w+r)**2 if x<w else 0)**.5
        level=z+(height(x)-.51)*curveZ-.032*x*(1-curveZ)
        pairs.append([(side*x,-side*y,level),(side*x,side*y,level)])
    strip(n,pairs,mat,t,min(.025,t*.36))
for side in [-1,1]:
    leaf(side,.098,2.32,1.715,'Linen cover',red,.106,.02)
    leaf(side,.128,2.25,1.66,'Endpaper',rim,.029,.03)
    for i in range(24):
        t=i/23
        leaf(side,.152+t*.358,2.208-.187*t+.004*m.sin(i*6.89),1.608+.005*m.sin(i*3.8),'Signature %02d'%i,edge if i%4==0 else page,.014,.065+.935*t)
    for i in range(15):
        if i in (2,8):continue
        start=.305 if i not in (3,9) else .44
        end=1.765 if i not in (1,7,14) else (1.26 if i==1 else 1.36)
        if i<2 and side<0: end=1.58 if i==0 else 1.11
        y=1.235-.17*i
        r=.059 if i<2 and side<0 else .013
        curve('Text line',[(side*x,y,height(x)-.005) for x in [start+(end-start)*j/26 for j in range(27)]],r,ink if r>.03 else line)
# Folded textile bookmarks, including a notch at the hanging end.
def ribbon(x0,dx,material,w,length,offset):
    pts=[]
    N=48
    for i in range(N+1):
        t=i/N
        y=1.64-3.24*t
        for j in range(17):
            s=j/16-.5
            x=x0+dx*t+s*w
            pts.append((x,y,height(x)+offset+.024*m.cos(s*5)+.032*m.cos(3*t)))
    for i in range(1,11):
        a=m.pi*i/20
        for j in range(17):
            s=j/16-.5
            x=x0+dx+s*w
            pts.append((x,-1.60-.22*m.sin(a),height(x)+offset+.024*m.cos(s*5)+.032*m.cos(3)-.22*(1-m.cos(a))))
    for i in range(1,21):
        t=i/20
        for j in range(17):
            s=j/16-.5
            x=x0+dx+s*w
            pts.append((x-.09*t,-1.82-.29*t*t,height(x)+offset+.024*m.cos(s*5)+.032*m.cos(3)-.22-t*(length-.23+.46*abs(s))))
    faces=[(i,i+17,i+18,i+1) for i in range(len(pts)-17) if i%17!=16]
    mesh('Woven bookmark',pts,faces,material,.026,.01)
ribbon(.53,.25,peach,.49,.6,.097)
ribbon(1.63,-.39,silk,.535,.88,.14)
# A loose sheet caught in the act of turning.
def turning(t,y):
    return (-1.88*t+.4*t*t, y+.13*t, .515+2.27*t-1.46*t*t+.1*t*y+.035*m.sin(y*1.7)*t)
strip('Turning page',[[turning(i/80,1.59),turning(i/80,-1.59)] for i in range(81)],page,.02,.009)
for i in range(12):
    if i==3:continue
    curve('Turning lines',[tuple(Vector(turning(.17+j*(.67 if i!=11 else .44)/24,1.2-i*.21))+Vector((.008,0,.006))) for j in range(25)],.012 if i>1 else .038,line if i>1 else ink)
# The bottom spine.
curve("Spine",[(0,-1.67,.04),(0,1.67,.04)],.074,red)
def aim(obj,pos):
    obj.rotation_euler=(Vector(pos)-obj.location).to_track_quat('-Z','Y').to_euler()
b.ops.object.camera_add(location=(4.7,-8.3,8.6))
cam=b.context.object;scene.camera=cam;cam.data.type='ORTHO';cam.data.ortho_scale=6.48
aim(cam,(0,0,.35))
scene.world=b.data.worlds.new('Paper studio')
scene.world.color=(.49,.47,.44)
for pos,power,r,color in [((-4,-4,7),740,4.2,(1,.93,.81)),((3,3,6),590,4.2,(1,.94,.86)),((4,-4,2),170,3.2,(.89,.93,1))]:
    b.ops.object.light_add(type='AREA',location=pos)
    light=b.context.object;light.data.energy=power;light.data.shape='DISK';light.data.size=r;light.data.color=color
    aim(light,(0,0,.35))
scene.render.engine='CYCLES'
scene.cycles.samples=32;scene.cycles.use_denoising=True
scene.render.film_transparent=True
scene.render.resolution_x=1450;scene.render.resolution_y=1220
scene.render.resolution_percentage=100
scene.view_settings.view_transform='AgX'
scene.view_settings.look='AgX - Medium High Contrast'
scene.render.image_settings.file_format='WEBP'
scene.render.image_settings.color_mode='RGBA'
scene.render.image_settings.quality=94
scene.render.filepath="//../assets/book.webp"
b.context.preferences.filepaths.save_version=0
b.ops.wm.save_as_mainfile(filepath=str(root/'book.blend'),compress=True)
b.ops.render.render(write_still=True)
