import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Headline, SceneBase, Glow, Grain, clamp } from "../components/SceneBase";
import { useDesign } from "../components/useDesign";

const checks=["Page elements identified","Form fields filled","Values checked","Ready for your review"];
export const ItChecks: React.FC = () => {
  const frame=useCurrentFrame(); const {fps}=useVideoConfig(); const {width,height,portrait,scale}=useDesign();
  return <SceneBase background="#071712">
    <Glow color="#63b993" size={width*.92} left="52%" top="60%" opacity={.19}/>
    <div style={{position:"absolute",top:portrait?"8%":"10%",width:"100%",display:"flex",justifyContent:"center"}}><Headline size={portrait?64:100}>It checks its work.</Headline></div>
    <div style={{position:"absolute",left:"50%",top:portrait?"55%":"57%",width:portrait?width*.84:width*.55,transform:"translate(-50%,-50%)",padding:`${34*scale}px ${42*scale}px`,borderRadius:26*scale,background:"linear-gradient(145deg,rgba(211,255,235,.11),rgba(211,255,235,.04))",border:"1px solid rgba(169,227,206,.22)",boxShadow:"0 40px 100px rgba(0,0,0,.33)",backdropFilter:"blur(25px)"}}>
      {checks.map((text,i)=>{const progress=spring({frame:Math.max(0,frame-(52+i*47)),fps,config:{damping:15,stiffness:115,mass:.7}});const done=frame>52+i*47+13;return <div key={text} style={{display:"flex",alignItems:"center",gap:19*scale,padding:`${17*scale}px 0`,borderBottom:i<checks.length-1?"1px solid rgba(204,255,230,.11)":"none",opacity:interpolate(frame,[35+i*22,55+i*22],[0,1],clamp),transform:`translateX(${(1-progress)*18*scale}px)`}}>
        <div style={{width:34*scale,height:34*scale,borderRadius:"50%",display:"grid",placeItems:"center",fontSize:20*scale,color:"#092016",background:done?"#a9e3ce":"rgba(169,227,206,.15)",boxShadow:done?"0 0 28px rgba(169,227,206,.24)":"none",transform:`scale(${done ? .92+progress*.08 : 1})`}}>{done?"✓":"·"}</div>
        <div style={{fontSize:(portrait?20:25)*scale,color:done?"#edf9f2":"rgba(237,249,242,.61)",letterSpacing:"-.015em"}}>{text}</div>
      </div>})}
    </div>
    <div style={{position:"absolute",bottom:portrait?"8%":"10%",left:"50%",transform:"translateX(-50%)",fontSize:15*scale,color:"rgba(216,246,230,.58)"}}>Settle. Verify. Then report back.</div><Grain/>
  </SceneBase>;
};
