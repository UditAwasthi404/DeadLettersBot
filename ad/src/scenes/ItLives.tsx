import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { Headline, SceneBase, Glow, KittyImage, Grain, clamp } from "../components/SceneBase";
import { useDesign } from "../components/useDesign";

export const ItLives: React.FC = () => {
  const frame=useCurrentFrame(); const {width,height,portrait,scale}=useDesign();
  const walk=interpolate(frame,[0,112,250],[portrait?.42:.25,portrait?.53:.46,portrait?.5:.48],clamp);
  const bob=Math.abs(Math.sin(frame/11))*8*scale; const stretch=frame>255&&frame<315?1+.06*Math.sin((frame-255)/60*Math.PI):1;
  return <SceneBase background="#190f18">
    <Glow color="#c8799d" size={width*.9} left="52%" top="60%" opacity={.2}/>
    <div style={{position:"absolute",top:portrait?"8%":"10%",width:"100%",display:"flex",justifyContent:"center"}}><Headline size={portrait?62:96}>It lives on your desktop.</Headline></div>
    <div style={{position:"absolute",inset:portrait?"27% 5% 16%":"28% 9% 17%",borderRadius:portrait?25:36,overflow:"hidden",background:"linear-gradient(145deg,#30303b,#111117 65%)",border:"1px solid rgba(255,255,255,.2)",boxShadow:"0 50px 140px rgba(0,0,0,.45)"}}>
      <div style={{position:"absolute",inset:0,opacity:.44,background:"radial-gradient(ellipse at 50% 110%,#76648c,transparent 60%),linear-gradient(135deg,#292634,#15141c)"}}/>
      <div style={{position:"absolute",bottom:"8%",left:"6%",right:"6%",height:1,background:"rgba(255,255,255,.15)"}}/>
      <div style={{position:"absolute",bottom:"10%",left:`${walk*100}%`,transform:`translate(-50%,${-bob}px) scale(${stretch})`,transition:"none"}}><KittyImage size={(portrait?190:230)*scale}/></div>
      <div style={{position:"absolute",left:`${(portrait?.50:.56)*100}%`,top:"35%",opacity:interpolate(frame,[87,111],[0,1],clamp),transform:`translateY(${(1-interpolate(frame,[87,111],[0,1],clamp))*18*scale}px)`,padding:`${16*scale}px ${22*scale}px`,borderRadius:"22px 22px 22px 6px",background:"rgba(248,246,255,.94)",color:"#201d29",fontSize:17*scale,boxShadow:"0 12px 44px rgba(0,0,0,.24)"}}>Ready when you are.<span style={{position:"absolute",bottom:-7,left:0,borderTop:"9px solid rgba(248,246,255,.94)",borderRight:"9px solid transparent"}}/></div>
      <div style={{position:"absolute",top:18*scale,left:20*scale,color:"rgba(255,255,255,.5)",fontSize:11*scale,letterSpacing:".13em"}}>YOUR DESKTOP</div>
    </div>
    <div style={{position:"absolute",bottom:portrait?"5%":"7%",left:"50%",transform:"translateX(-50%)",fontSize:15*scale,color:"rgba(255,235,244,.58)"}}>A companion, always close at hand.</div>
    <Grain/>
  </SceneBase>;
};
