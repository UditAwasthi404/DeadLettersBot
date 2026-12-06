import React from "react";
import { interpolate, useCurrentFrame, spring, useVideoConfig } from "remotion";
import { Headline, SceneBase, Glow, KittyImage, Grain, clamp } from "../components/SceneBase";
import { useDesign } from "../components/useDesign";
import { theme } from "../theme";

export const ItAsks: React.FC = () => {
  const frame=useCurrentFrame(); const {fps}=useVideoConfig(); const {width,height,portrait,scale}=useDesign();
  const rise=spring({frame:Math.max(0,frame-48),fps,config:{damping:18,stiffness:100,mass:.8}});
  const press=spring({frame:Math.max(0,frame-252),fps,config:{damping:13,stiffness:180,mass:.5}});
  const ripple=interpolate(frame,[260,306],[0,1],clamp);
  return <SceneBase background="#13111f">
    <Glow size={width*.9} left="50%" top="63%" opacity={.28}/>
    <div style={{position:"absolute",top:portrait?"8%":"10%",width:"100%",display:"flex",justifyContent:"center"}}><Headline size={portrait?72:108}>It asks first.</Headline></div>
    <KittyImage size={portrait?210*scale:250*scale} style={{position:"absolute",left:"50%",top:portrait?"31%":"36%",transform:`translate(-50%,-50%) scale(${.96+rise*.04})`}}/>
    <div style={{position:"absolute",left:"50%",top:portrait?"66%":"66%",width:portrait?width*.86:width*.56,transform:`translate(-50%,-50%) translateY(${(1-rise)*70*scale}px)`,opacity:rise,borderRadius:24*scale,padding:26*scale,background:"rgba(29,27,39,.88)",border:"1px solid rgba(217,209,255,.23)",boxShadow:"0 30px 90px rgba(0,0,0,.5),0 0 44px rgba(180,167,245,.09)",backdropFilter:"blur(30px)"}}>
      <div style={{fontSize:12*scale,letterSpacing:".16em",color:theme.color.lavender,textTransform:"uppercase",marginBottom:12*scale}}>Ready for your review</div>
      <div style={{fontSize:(portrait?24:30)*scale,fontWeight:600,marginBottom:8*scale}}>Send this message?</div>
      <div style={{fontSize:15*scale,lineHeight:1.5,color:"#b8b4c3",marginBottom:21*scale}}>The agent will submit only after you approve.</div>
      <div style={{display:"flex",gap:10*scale,alignItems:"center"}}>
        {[{t:"Approve",bg:theme.color.lavender,fg:"#171421"},{t:"Deny",bg:"rgba(255,255,255,.08)",fg:"#eceaf3"},{t:"Take over",bg:"transparent",fg:"#c7c2d5"}].map((b,i)=><div key={b.t} style={{position:"relative",flex: i===2?1:"initial",padding:`${12*scale}px ${((i===0?22:16)*scale)}px`,textAlign:"center",borderRadius:14*scale,whiteSpace:"nowrap",fontSize:14*scale,fontWeight:600,color:b.fg,background:b.bg,border:i===2?"1px solid rgba(255,255,255,.11)":"none",transform:i===0?`scale(${1-.035*press})`:"none",boxShadow:i===0?`0 0 ${18*ripple*scale}px rgba(180,167,245,.55)`:"none"}}>{b.t}{i===0&&<span style={{position:"absolute",inset:-8*scale,borderRadius:19*scale,border:`1px solid rgba(217,209,255,${.55*(1-ripple)})`,transform:`scale(${1+ripple*.5})`,opacity:1-ripple}}/>}</div>)}
      </div>
    </div>
    <Grain/>
  </SceneBase>;
};
