import bpy as b, math as m, os
from mathutils import Vector
from math import sin,cos,pi
D=os.path.dirname(os.path.abspath(__file__))
s=b.context.scene
for obj in list(s.objects): b.data.objects.remove(obj,do_unlink=True)
mats={}
def mat(c):
 if c not in mats:
  q=b.data.materials.new(c);q.use_nodes=True
  bs=q.node_tree.nodes.get('Principled BSDF')
  bs.inputs['Base Color'].default_value=tuple((int(c[i:i+2],16)/255)**2.2 for i in (0,2,4))+(1,)
  bs.inputs['Roughness'].default_value=.22 if c in [gold,eye] else .58
  if c==gold:bs.inputs['Metallic'].default_value=.56
  mats[c]=q
 return mats[c]
def base(o,p,c,par=None):
 o.parent=par;o.location=p
 if c:o.data.materials.append(mat(c))
 return o
def group(name,p,par=None):
 o=b.data.objects.new(name,None);s.collection.objects.link(o);return base(o,p,None,par)
def smooth(o):
 for f in o.data.polygons:f.use_smooth=True
def ball(p,r,c,a=None):
 b.ops.mesh.primitive_uv_sphere_add(segments=36,ring_count=24)
 o=b.context.object;o.scale=(r,r,r) if isinstance(r,(float,int)) else r;smooth(o)
 return base(o,p,c,a)
def box(p,r,c,d=.08,a=None):
 b.ops.mesh.primitive_cube_add(size=1)
 o=b.context.object
 for v in o.data.vertices:
  for i in range(3):v.co[i]*=r[i]
 if d:
  mod=o.modifiers.new('Round','BEVEL');mod.width=d;mod.segments=6
  smooth(o);o.modifiers.new('Normals','WEIGHTED_NORMAL')
 return base(o,p,c,a)
def line(pts,w,c,a=None,cap=True):
 cu=b.data.curves.new('Stroke','CURVE');cu.dimensions='3D';cu.bevel_depth=w;cu.bevel_resolution=4;cu.resolution_u=16
 h=cu.splines.new('BEZIER');h.bezier_points.add(len(pts)-1)
 for v,p in zip(h.bezier_points,pts):v.co=p;v.handle_left_type=v.handle_right_type='AUTO'
 o=b.data.objects.new('Stroke',cu);s.collection.objects.link(o)
 if cap:
  for p in (pts[0],pts[-1]):ball(p,w,c,a)
 return base(o,(0,0,0),c,a)
def ring(p,r,w,c,a):
 b.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=w,major_segments=64,minor_segments=12)
 o=b.context.object;o.rotation_euler.x=pi/2;smooth(o);return base(o,p,c,a)
def star(p,r,c,a=None):
 vs=[(sin(i*pi/5)*r*(.5 if i%2 else 1),0,cos(i*pi/5)*r*(.5 if i%2 else 1)) for i in range(10)]
 me=b.data.meshes.new('Star');me.from_pydata(vs,[],[list(range(10))]);o=b.data.objects.new('Star',me);s.collection.objects.link(o)
 o.modifiers.new('Depth','SOLIDIFY').thickness=.03
 mod=o.modifiers.new('Edge','BEVEL');mod.width=.012;mod.segments=3
 return base(o,p,c,a)
def key(o,path,n,val):
 setattr(o,path,val);o.keyframe_insert(data_path=path,frame=n)
gold='FFB60B';eye='301815';white='FFF8E9';navy='19284B';red='E63928';wood='DD9654';mint='73C8B2'
for j in range(23):box((0,j*.63-9,-.08),(23,.629,.15),['EDBB81','F3C48E','EDB882'][j%3],.008)
ball((0,-.55,.007),(3.8,3.55,.092),'FFA875')
box((0,5,4),(22,.3,9),'A6D3BE')
box((0,4.76,.18),(15,.16,.36),white)
for x,z,r in [(-.82,5.75,.31),(.28,5.13,.19),(-1.3,4.69,.13),(.67,6.45,.38),(-.12,3.96,.14)]:star((x,4.78,z),r,'FFE4A1')
box((-3.05,4.72,4.88),(2.55,.12,3.97),'FFF3CC')
for x in [-4.3,-3.06,-1.79]:box((x,4.6,4.88),(.11,.18,4.08),white)
box((-3,4.57,5),(2.55,.2,.11),white)
for i in range(5):ball((-1.94+i*.136,4.36,5),(.145,.21,2.77),'92BDE1')
for z in [.51,2.49]:box((-2.35,2.37,z),(3.46,.22,.21),white)
for i in range(12):box((-4+i*.3,2.37,1.51),(.104,.13,2.07),white)
box((-2.3,3.3,1.19),(3.42,1.46,.46),'FFA997',.19)
for z in [.24,1.81,3.43]:box((2.29,3.67,z),(3.1,1.42,.19),wood)
for x in [.87,3.7]:box((x,3.67,1.87),(.21,1.4,3.22),wood)
for i,c in enumerate([mint,'F4BD36',red,'88B9DE']):box((1.39+i*.59,3.48,2.23),(.59,.62,.65),c)
ball((1.65,3.55,4.02),(.54,.42,.59),'BE7844')
for k in [-1,1]:
 ball((1.65+k*.4,3.55,4.88),.225,'AE643A');ball((1.65+k*.4,3.22,3.78),.245,'CA8D50')
ball((1.65,3.5,4.55),(.565,.47,.54),'CC8B52')
ball((1.65,3.06,4.44),(.26,.12,.19),'FFD6A0');ball((1.65,2.94,4.51),.073,eye)
for k in [-1,1]:ball((1.65+.21*k,3.056,4.63),.045,eye)
for i,c in enumerate([red,gold,mint,'7EBFF4']):ball((2.94,3.5,3.66+i*.28),(.54-i*.082,.54-i*.082,.19),c)
ball((2.94,3.5,4.79),.18,red)
for k in [-1,1]:
 dex=k==1; x=k*1.175
 skin='BD693D' if dex else 'FFB581';suit='7BB837' if dex else '7CBFFA';hair='4A251D' if dex else 'FF9E00'
 root=group('Dexter' if dex else 'Milo',(x,0,0))
 ball((0,0,.98),(.686,.61,.88),suit,root)
 for j in [-1,1]:
  ball((j*.396,-.38,.49),(.372,.64,.356),suit,root)
  ball((j*.42,-.844,.46),(.345,.34,.378),suit,root)
  for t in [-1,0,1]:ball((j*.42+t*.132,-1.112,.54-.04*abs(t)),(.099,.088,.112),suit,root)
 for z in [.81,1.08,1.35]:ball((0,-.604,z),(.062,.04,.062),'B1DC52' if dex else 'B6DEFF',root)
 if not dex:
  for j in [-1,1]:ball((j*.165,-.622,1.47),(.19,.109,.147),red,root)
  ball((0,-.734,1.47),.096,'C72623',root)
 arm=group('Arm',(k*.5,-.17,1.35),root)
 line([(0,0,0),(.21*k,-.1,-.22),(.27*k,-.39,-.42)],.216,suit,arm)
 ball((.27*k,-.45,-.5),.205,skin,arm)
 ball((.17*k,-.59,-.426),.094,skin,arm)
 h=group('Head',(0,0,2.52),root)
 for n,t in [(1,0),(11,.28),(20,1),(29,.95),(37,.27),(48,.8)]:
  key(h,'rotation_euler',n,(-.02+.205*t,.045*k+.08*k*t,-k*(.12+.14*t)))
  key(h,'location',n,(0,-.045*t,2.52+.045*sin(n*.35)+(.11 if dex and n==29 else 0)))
 head=ball((0,0,0),(1.158,.937,1.053),skin,h)
 for v in head.data.vertices:
  for i in range(3):v.co[i]=m.copysign(abs(v.co[i])**.8,v.co[i])
 for j in [-1,1]:
  ball((j*1.093,0,-.139),(.184,.132,.224),skin,h)
  ball((j*.686,-.8,-.25),(.159,.033,.125),'EE7759' if not dex else 'D75537',h)
  e=group('Blink',(j*.423,-.901,.079),h)
  ball((0,0,0),(.259,.083,.301),white,e)
  ball((-.088*k,-.065,-.076),(.155,.057,.231),eye,e)
  ball((-.088*k-.036,-.117,.029),(.034,.012,.046),'FFFFFF',e)
  for n,t in [(1,1),(10+k*4,1),(12+k*4,.065),(14+k*4,1),(48,1)]:key(e,'scale',n,(1,1,t))
  if dex:ring((j*.445,-1.033,.075),.395,.046,navy,h)
  y=.553 if dex else .491
  line([(j*.255,-.856,y+(.072 if dex else .07*j)),(j*.405,-.833,y),(j*.552,-.763,y+(-.042 if dex else .09*j))],.051,'653221',h)
 ball((0,-.978,-.125),(.108,.105,.093),'F29364' if not dex else 'D77944',h)
 if dex:
  line([(-.095,-1.026,.108),(0,-1.044,.143),(.095,-1.026,.108)],.034,navy,h)
  mouth=ball((0,-.899,-.351),(.084,.035,.116),'521E17',h)
  for n,v in [(1,.04),(16,.06),(24,.135),(34,.1),(48,.075)]:key(mouth,'scale',n,(.079,.033,v))
  for j in range(12):
   t=2*pi*j/12
   ball((.88*cos(t),.67*sin(t),.809+.068*sin(j*4)),(.328,.339,.319),hair,h)
  ball((0,0,.96),(.8,.699,.36),hair,h)
 else:
  ball((0,.042,.792),(.974,.781,.36),hair,h)
  curl=line([(-.87,-.37,.64),(-.49,-.61,.91),(.21,-.61,1.09),(.337,-.52,1.32),(.11,-.5,1.55),(-.177,-.51,1.44)],.29,hair,h,False)
  for pt,r in zip(curl.data.splines[0].bezier_points,[.16,.83,1,.75,.38,.015]):pt.radius=r
  line([(-.207,-.904,-.323),(-.079,-.912,-.4),(.106,-.909,-.38),(.206,-.91,-.301)],.026,eye,h)
 a=group('Deal',(-k*.44,-.18,1.27),root)
 line([(0,0,0),(-k*.18,-.34,-.143),(-k*.37,-.81,-.072)],.19,suit,a)
 ball((-k*.417,-.91,-.042),.189,skin,a)
 for j in [-1,0,1]:ball((-k*.425+j*.085,-1.027,-.064),(.068,.091,.102),skin,a)
 if not dex:
  ball((.512,-1.045,.025),.089,skin,a)
  coin=group('Coin',(.575,-.941,.16),a)
  ball((0,0,0),(.243,.056,.243),gold,coin);ring((0,-.032,0),.216,.017,gold,coin);star((0,-.068,0),.153,'FFDD54',coin)
  for n,t in [(1,.018),(8,.043),(19,.31),(24,.235),(32,.25),(39,.338),(48,.25)]:
   key(a,'rotation_euler',n,(-t,-t*.35,-.305 if n<=8 else -.03));key(coin,'rotation_euler',n,(t,.1,.51*sin(n*.244)))
 else:
  for n,t in [(1,0),(25,0),(32,.16),(36,-.015),(41,.084),(48,.025)]:key(a,'rotation_euler',n,(-t,0,0))
# Till
box((0,-1.36,.41),(1.23,.99,.642),'EC4934',.112)
box((0,-1.87,.414),(.955,.07,.309),'FFDD9C',.034)
ball((0,-1.933,.399),(.088,.049,.088),red)
box((0,-1.053,.837),(1.16,.318,.598),red,.095)
box((0,-1.238,.91),(.867,.089,.29),'FFF3CA',.041)
for i in range(3):
 for j in range(2):box(((i-1)*.319,-1.432-j*.222,.756),(.26,.177,.129),['7ECFEB','FFCA32',mint][(i+j)%3],.044)
def aim(o,p):o.rotation_euler=(Vector(p)-o.location).to_track_quat('-Z','Y').to_euler()
def lamp(p,w,size,color):
 b.ops.object.light_add(type='AREA',location=p);o=b.context.object;o.data.energy=w;o.data.shape='DISK';o.data.size=size;o.data.color=color;aim(o,(0,0,1.55))
lamp((-4,-4,7),780,5,(1,.85,.67));lamp((4,-4,4),415,4,(.85,.92,1));lamp((-3,2,6),920,3,(1,.78,.47))
b.ops.object.camera_add(location=(0,-13.7,4.52));cam=b.context.object;s.camera=cam;aim(cam,(0,0,2.29));cam.data.lens=53
cam.data.dof.use_dof=True;cam.data.dof.focus_distance=13.12;cam.data.dof.aperture_fstop=0.85
s.world=b.data.worlds.new('Cream');s.world.color=(.36,.32,.28)
s.render.engine='CYCLES';s.cycles.samples=6;s.cycles.max_bounces=3;s.cycles.use_denoising=True
s.view_settings.view_transform='AgX';s.view_settings.look='AgX - Medium High Contrast'
s.render.resolution_x=540;s.render.resolution_y=960;s.render.resolution_percentage=100;s.render.fps=16;s.frame_start=1;s.frame_end=48;s.frame_set(23)
for color,scale,strength in [('FFA875',390,.49),('7CBFFA',180,.17),('7BB837',180,.17)]:
 tree=mats[color].node_tree
 noise=tree.nodes.new('ShaderNodeTexNoise');noise.inputs['Scale'].default_value=scale
 bump=tree.nodes.new('ShaderNodeBump');bump.inputs['Strength'].default_value=strength;bump.inputs['Distance'].default_value=.024
 tree.links.new(noise.outputs['Fac'],bump.inputs['Height']);tree.links.new(bump.outputs['Normal'],tree.nodes.get('Principled BSDF').inputs['Normal'])
s.render.filepath='//frames/';s.render.image_settings.file_format='PNG';b.context.preferences.filepaths.save_version=0
b.ops.wm.save_as_mainfile(filepath=D+'/Milo-Dexter.blend')
