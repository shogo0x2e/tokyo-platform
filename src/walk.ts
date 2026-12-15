import * as T from 'three'
import { obstacles } from './parts'
import { Soundscape } from './audio'
import { waterMargin, splash } from './waterline'
import { transit, tremor, reveal, collapse } from './transit'
import type { stationUI } from './ui'

const {damp,clamp}=T.MathUtils
const start={x:2.36,z:10.26,yaw:.046,pitch:-.036}

function constrain(p:T.Vector2) {
  const r=.248
  p.x=clamp(p.x,-3.433,3.433)
  p.y=clamp(p.y,-53.34,53.34)
  for(const {x,z,w,d} of obstacles){
    const dx=p.x-clamp(p.x,x-w,x+w)
    const dz=p.y-clamp(p.y,z-d,z+d)
    const dist=dx*dx+dz*dz
    if(dist>=r*r || dist===0) continue
    const push=r/Math.sqrt(dist)-1
    p.x+=dx*push
    p.y+=dz*push
  }
}

export function walker(canvas:HTMLCanvasElement, camera:T.PerspectiveCamera, ui:ReturnType<typeof stationUI>) {
  const pos=new T.Vector2(start.x,start.z)
  const velocity=new T.Vector2()
  const target=new T.Vector2()
  const last=new T.Vector2()
  const keys=new Set<string>()
  const audio=new Soundscape()
  const help=(show:boolean)=>document.body.classList.toggle('help',show)
  let pitch=start.pitch,yaw=start.yaw,height=1.564,roll=0
  let aim=yaw,tilt=pitch,cycle=0,weight=0,crouch=0
  let dragging=false, crouchToggle=false
  let lookPointerId:number|null=null, lookX=0, lookY=0
  let stickPointerId:number|null=null, stickX=0, stickY=0
  let turnFrom:number|undefined
  let tiltFrom=0, manual=false
  const stick=document.getElementById('stick')
  const stickKnob=document.getElementById('stickKnob')
  const btnCrouch=document.getElementById('btnCrouch')
  const btnMute=document.getElementById('btnMute')
  const btnRestart=document.getElementById('btnRestart')
  function resetStick(){
    stickPointerId=null
    stickX=0; stickY=0
    stick?.classList.remove('active')
    if(stickKnob)stickKnob.style.transform=''
  }
  function updateStick(clientX:number,clientY:number){
    if(!stick||!stickKnob)return
    const rect=stick.getBoundingClientRect()
    const radius=rect.width*.34
    const dx=clientX-(rect.left+rect.width*.5)
    const dy=clientY-(rect.top+rect.height*.5)
    const dist=Math.hypot(dx,dy)
    const clamped=Math.min(dist,radius)
    const nx=dist>0?dx/dist:0, ny=dist>0?dy/dist:0
    const mag=clamped/radius
    stickKnob.style.transform=`translate(${(nx*clamped).toFixed(1)}px,${(ny*clamped).toFixed(1)}px)`
    if(mag<.08){stickX=0;stickY=0}
    else{
      const scaled=(mag-.08)/.92
      stickX=nx*scaled
      stickY=-ny*scaled
    }
  }
  function move(dx:number,dy:number) {
    if(transit.seconds>=0 && (dx||dy))manual=true
    aim-=clamp(dx,-350,350)*.00192
    tilt=clamp(tilt-clamp(dy,-350,350)*.00192,-1.42,1.42)
  }
  const locked=()=>document.pointerLockElement===canvas
  function begin(){
    transit.running=true
    audio.start()
    help(false)
  }
  const clear=()=>{
    keys.clear()
    dragging=false
    lookPointerId=null
    resetStick()
    velocity.set(0,0)
  }
  function restart(){
    pos.set(start.x,start.z)
    aim=yaw=start.yaw
    tilt=pitch=start.pitch
    height=1.564
    roll=cycle=weight=crouch=0
    crouchToggle=false
    btnCrouch?.setAttribute('aria-pressed','false')
    transit.restart()
    ui.resetCrossing()
    begin()
    clear()
  }
  document.addEventListener('pointerlockchange',()=>{
    clear()
    help(!locked())
  })
  window.addEventListener('blur',()=>{clear();audio.pause()})
  window.addEventListener('focus',()=>{if(transit.running)audio.start()})
  canvas.addEventListener('pointerdown',event=>{
    if(!document.body.classList.contains('ready'))return
    if(event.pointerType==='touch'){
      begin()
      if(lookPointerId===null){
        lookPointerId=event.pointerId
        lookX=event.clientX
        lookY=event.clientY
        try { canvas.setPointerCapture(event.pointerId) } catch { /* ignore */ }
      }
      return
    }
    if(event.button!==0)return
    dragging=true
    begin()
    canvas.focus()
    if(!locked()) {
      // Drag and arrow-key look remain usable in embedded browser windows.
      try {void canvas.requestPointerLock?.()?.catch(()=>{})} catch { /* drag */ }
    }
  })
  canvas.addEventListener('pointermove',event=>{
    if(event.pointerType==='touch' && event.pointerId===lookPointerId){
      const dx=event.clientX-lookX, dy=event.clientY-lookY
      lookX=event.clientX; lookY=event.clientY
      move(dx*1.45,dy*1.45)
    }
  })
  const endLook=(event:PointerEvent)=>{
    if(event.pointerId===lookPointerId)lookPointerId=null
  }
  canvas.addEventListener('pointerup',endLook)
  canvas.addEventListener('pointercancel',endLook)
  // iOS Safari reliably unlocks AudioContext on touchend as well as pointerdown.
  canvas.addEventListener('touchend',()=>{if(transit.running)audio.start()},{passive:true})

  if(stick){
    stick.addEventListener('pointerdown',event=>{
      if(!document.body.classList.contains('ready') || stickPointerId!==null)return
      event.stopPropagation()
      begin()
      stickPointerId=event.pointerId
      stick.classList.add('active')
      try { stick.setPointerCapture(event.pointerId) } catch { /* ignore */ }
      updateStick(event.clientX,event.clientY)
    })
    stick.addEventListener('pointermove',event=>{
      if(event.pointerId!==stickPointerId)return
      event.stopPropagation()
      updateStick(event.clientX,event.clientY)
    })
    const endStick=(event:PointerEvent)=>{
      if(event.pointerId===stickPointerId)resetStick()
    }
    stick.addEventListener('pointerup',endStick)
    stick.addEventListener('pointercancel',endStick)
  }

  window.addEventListener('pointerup',()=>{dragging=false})
  window.addEventListener('mousemove',e=>{
    if(locked()||dragging)move(e.movementX,e.movementY)
  })
  function cross(){
    ui.acknowledgeTravel()
    begin()
    transit.travel()
    canvas.focus()
  }
  document.querySelectorAll('#cross,#mobileCross,#returnHint').forEach(button=>button.addEventListener('click',cross))
  btnCrouch?.addEventListener('click',()=>{
    begin()
    crouchToggle=!crouchToggle
    btnCrouch.setAttribute('aria-pressed',String(crouchToggle))
  })
  btnMute?.addEventListener('click',()=>{
    begin()
    const muted=audio.toggle()
    btnMute.setAttribute('aria-pressed',String(muted))
  })
  btnRestart?.addEventListener('click',restart)
  window.addEventListener('keydown',e=>{
    if(e.metaKey||e.ctrlKey||e.altKey||e.repeat||!document.body.classList.contains('ready'))return
    if(e.code==='KeyF'){ui.toggleReflections();return}
    if(e.code==='KeyH'){document.body.classList.toggle('help'); return}
    if(e.code==='KeyM'){const muted=audio.toggle();btnMute?.setAttribute('aria-pressed',String(muted));return}
    if(e.code==='KeyP'){ui.togglePerf();return}
    if(e.code==='KeyT'){e.preventDefault();cross();return}
    if(e.code==='Escape'){clear();help(true);return}
    if(e.code==='KeyR'){restart();return}
    if(!/^(Key[WASDC]|ShiftLeft|ShiftRight|Arrow(Up|Down|Left|Right))$/.test(e.code))return
    e.preventDefault()
    keys.add(e.code)
    begin()
  })
  window.addEventListener('keyup',e=>keys.delete(e.code))
  const down=(code:string)=>Number(keys.has(code))
  function advanceLocomotion(
    dt:number,t:number,dirX:number,dirZ:number,pace:number,moveScale:number,
    forwardX:number,forwardZ:number,audioYaw:number
  ){
    target.set(dirX,dirZ)
    if(target.lengthSq()>0)target.normalize().multiplyScalar(pace*moveScale)
    velocity.lerp(target,1-Math.exp(-dt*(target.lengthSq()?10:14)))
    last.copy(pos)
    pos.addScaledVector(velocity,dt)
    constrain(pos)
    const traveled=pos.distanceTo(last)
    const speed=traveled/Math.max(.0001,dt)
    const stride=.632+.086*speed
    const old=Math.floor(cycle/Math.PI)
    cycle+=traveled*Math.PI/stride
    if(Math.floor(cycle/Math.PI)!==old){
      const side=old%2?.111:-.111
      const x=pos.x-side*forwardZ+.17*forwardX, z=pos.y+side*forwardX+.17*forwardZ
      const wet=transit.age.value>.5?T.MathUtils.smoothstep(waterMargin(x,z),0,.21):0
      if(wet>0)splash(x,z,t)
      audio.step(speed,Math.abs(pos.x)>2.95,wet,side)
    }
    audio.position(pos.x,pos.y,audioYaw)
    weight=damp(weight,clamp(speed/1.67,0,1.39),12,dt)
    return weight
  }

  return {
    step(dt:number,t:number){
      const time=transit.seconds
      if(time<0){
        manual=false
        turnFrom=undefined
      }
      move(857*dt*(down('ArrowRight')-down('ArrowLeft')),631*dt*(down('ArrowDown')-down('ArrowUp')))
      const strafe=clamp(down('KeyD')-down('KeyA')+stickX,-1,1)
      const forward=clamp(down('KeyW')-down('KeyS')+stickY,-1,1)
      const stickMag=Math.hypot(stickX,stickY)
      // Only a stationary viewer glances up automatically. Any look or walking
      // input takes over immediately, from the angle already on screen.
      if(!transit.manual && time>.4 && time<4.5) {
        if(strafe||forward)manual=true
        if(!manual){
          if(turnFrom===undefined){turnFrom=aim;tiltFrom=tilt}
          const u=T.MathUtils.smootherstep(time,.67,4.18)
          const arc=-.396-turnFrom
          aim=turnFrom+Math.atan2(Math.sin(arc),Math.cos(arc))*u
          tilt=T.MathUtils.lerp(tiltFrom,.117,u)
        }
      }
      yaw=damp(yaw,aim,26,dt)
      pitch=damp(pitch,tilt,25,dt)
      crouch=damp(crouch,Math.max(down('KeyC'),crouchToggle?1:0),10,dt)
      const fast=down('ShiftLeft')||down('ShiftRight')||stickMag>.85
      const pace=(fast?3.12:1.69)*(1-crouch*.58)
      const moveScale=Math.min(1,Math.hypot(strafe,forward))
      const sin=Math.sin(yaw),cos=Math.cos(yaw)
      advanceLocomotion(dt,t,strafe*cos-forward*sin,-forward*cos-strafe*sin,pace,moveScale,-sin,-cos,yaw)
      const shift=Math.sin(cycle)
      const bob=-Math.cos(cycle*2)
      const sway=weight*.04*shift+.002*Math.sin(t*1.4)
      const breath=.0039*Math.sin(t*1.74)
      const y=1.563-.603*crouch+weight*(bob*.026+Math.sin(cycle*4)*.004)+breath
      height=damp(height,y,39,dt)
      roll=damp(roll,clamp((yaw-aim)*.087,-.048,.048)-.013*strafe-.014*weight*shift,12,dt)
      camera.rotation.set(pitch+weight*(bob*.005+.0037*Math.sin(cycle*4))+breath*.41,
        yaw+.007*shift*weight+.0014*Math.sin(t*1.22),roll+.0018*Math.cos(t*.84),'YXZ')
      camera.position.set(pos.x+cos*sway,height,pos.y-sin*sway)
      if(time>=0) {
        const kick=.51*tremor(time,.68)+tremor(time,reveal)+1.26*tremor(time,collapse)
        const tide=transit.field.value.z
        camera.rotation.x+=.032*kick+.0026*tide*Math.sin(1.9*time)
        camera.rotation.y+=.009*kick*Math.cos(63*time)
        camera.rotation.z+=.019*kick+.014*tide*Math.cos(.79*time)
        camera.position.y+=.058*kick
      }
      return weight
    },
    vrStep(dt:number,t:number,strafe:number,forward:number,fast:boolean,gazeDirX:number,gazeDirZ:number,gazeYaw:number){
      const pace=fast?3.12:1.69
      const moveScale=Math.min(1,Math.hypot(strafe,forward))
      const dirX=forward*gazeDirX-strafe*gazeDirZ
      const dirZ=forward*gazeDirZ+strafe*gazeDirX
      const w=advanceLocomotion(dt,t,dirX,dirZ,pace,moveScale,gazeDirX,gazeDirZ,gazeYaw)
      return {x:pos.x,z:pos.y,weight:w}
    },
    begin,
    restart(){
      restart()
      return {x:pos.x,z:pos.y,yaw}
    },
    getPose(){
      return {x:pos.x,z:pos.y,yaw}
    },
    syncPose(x:number,z:number,yawVal:number){
      pos.set(x,z)
      constrain(pos)
      aim=yaw=yawVal
      velocity.set(0,0)
    }
  }
}
