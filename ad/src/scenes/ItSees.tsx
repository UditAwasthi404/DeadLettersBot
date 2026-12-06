import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { Headline, SceneBase, Glow, Grain, clamp } from "../components/SceneBase";
import { ScreenFrame } from "../components/ScreenFrame";
import { Mark } from "../components/Mark";
import { useDesign } from "../components/useDesign";
import { theme } from "../theme";

export const ItSees: React.FC = () => {
  const frame=useCurrentFrame(); const {width,height,portrait,scale}=useDesign();
  const enter=interpolate(frame,[0,44],[.82,1],clamp); const opacity=interpolate(frame,[0,22],[0,1],clamp);
  const marks=[{x:.24,y:.32},{x:.71,y:.39},{x:.59,y:.72}];
  return <SceneBase background="#08091b">
    <Glow color="#4e50c7" size={width*.85} left="51%" top="58%" opacity={.18}/>
    <div style={{position:"absolute",top:portrait?"8%":"10%",width:"100%",display:"flex",justifyContent:"center",zIndex:2}}><Headline size={portrait?76:112}>It sees.</Headline></div>
    <div style={{position:"absolute",left:"50%",top:portrait?"54%":"61%",width:(portrait?width*.91:width*.68),transform:`translate(-50%,-50%) scale(${enter})`,opacity,filter:"drop-shadow(0 50px 90px rgba(0,0,0,.62))"}}>
      <ScreenFrame width="100%" />
      <div style={{position:"absolute",inset:0,border:"1px solid rgba(207,201,255,.27)",borderRadius:12*scale,pointerEvents:"none"}}/>
      {marks.map((p,i)=><Mark key={i} x={`${p.x*100}%`} y={`${p.y*100}%`} label={`e${i+1}`} from={54+i*38} scale={scale}/>) }
    </div>
    <div style={{position:"absolute",bottom:portrait?"5%":"1%",left:"50%",transform:"translateX(-50%)",fontSize:15*scale,color:"rgba(230,229,245,.7)",letterSpacing:".05em",zIndex:2}}>Live app interface · accessible page elements</div>
    <Grain/>
  </SceneBase>;
};
