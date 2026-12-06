import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { Headline, SceneBase, Glow, KittyImage, clamp } from "../components/SceneBase";
import { OrbitingScreens } from "../components/OrbitingScreens";
import { useDesign } from "../components/useDesign";

export const Finale: React.FC = () => {
  const frame=useCurrentFrame(); const {width,height,portrait,scale}=useDesign();
  const rise=interpolate(frame,[0,105],[.35,1],clamp); const hop=frame>500&&frame<550?Math.sin((frame-500)/50*Math.PI)*36*scale:0;
  const beat=.5+.5*Math.cos(frame*2*Math.PI/45);
  const black=interpolate(frame,[610,660],[0,1],clamp);
  return <SceneBase background="#050508">
    <Glow size={width*(.84+.01*beat)} left="50%" top="50%" opacity={(.12+.1*beat)*(1-black)}/>
    <div style={{position:"absolute",inset:0,opacity:rise*(1-black)}}><OrbitingScreens/></div>
    <KittyImage size={(portrait?330:390)*scale} style={{position:"absolute",left:"50%",top:portrait?"44%":"47%",transform:`translate(-50%,-50%) translateY(${-hop}px) scale(${rise})`,opacity:rise*(1-black)}}/>
    <div style={{position:"absolute",inset:0,background:"#000",opacity:black}}/>
    <div style={{position:"absolute",left:"50%",top:portrait?"48%":"49%",transform:"translate(-50%,-50%)",width:"90%",textAlign:"center",opacity:interpolate(frame,[626,675],[0,1],clamp)}}>
      <Headline size={portrait?82:128}>Nimbus Kitty.</Headline>
      <div style={{fontSize:20*scale,color:"#c5c2ce",letterSpacing:"-.01em",marginTop:24*scale}}>Your computer, on autopilot.</div>
      <div style={{width:70*scale,height:2*scale,margin:`40px auto 0`,background:"#b4a7f5",boxShadow:`0 0 ${16+18*beat*scale}px #b4a7f5`,opacity:.35+.58*beat}}/>
    </div>
  </SceneBase>;
};
