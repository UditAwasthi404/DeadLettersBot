import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { Headline, SceneBase, Glow, Grain, clamp } from "../components/SceneBase";
import { useDesign } from "../components/useDesign";
import { theme } from "../theme";

const message = "Could you help me plan a quiet weekend away?";
export const ItTypes: React.FC = () => {
  const frame=useCurrentFrame(); const {width,height,portrait,scale}=useDesign();
  const count=Math.min(message.length,Math.max(0,Math.floor((frame-90)/3.25))); const typed=message.slice(0,count);
  const cardW=portrait?width*.84:width*.61;
  return <SceneBase background="#1b100f">
    <Glow color="#e68f6d" size={width*.9} left="52%" top="56%" opacity={.23}/>
    <div style={{position:"absolute",top:portrait?"8%":"10%",width:"100%",display:"flex",justifyContent:"center"}}><Headline size={portrait?68:104}>It types like you.</Headline></div>
    <div style={{position:"absolute",left:"50%",top:portrait?"53%":"57%",width:cardW,transform:"translate(-50%,-50%)",borderRadius:24*scale,padding:36*scale,background:"linear-gradient(145deg,rgba(255,255,255,.1),rgba(255,255,255,.045))",border:"1px solid rgba(255,238,228,.17)",boxShadow:"0 45px 120px rgba(0,0,0,.38)",backdropFilter:"blur(24px)"}}>
      <div style={{fontSize:12*scale,letterSpacing:".16em",color:"#f5ae82",textTransform:"uppercase",marginBottom:26*scale}}>Message draft</div>
      <div style={{fontSize:(portrait?27:38)*scale,lineHeight:1.5,color:"#f8eee8",minHeight:112*scale}}>{typed}<span style={{display:"inline-block",width:2*scale,height:33*scale,verticalAlign:"middle",marginLeft:4*scale,background:theme.color.warm,boxShadow:"0 0 14px #f5ae82",opacity:frame%32<23?1:0}}/></div>
      <div style={{height:1,background:"rgba(255,255,255,.12)",margin:"24px 0"}}/>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",color:"rgba(255,242,234,.55)",fontSize:14*scale}}><span>Drafted for your review</span><span style={{borderRadius:30,padding:`10px ${18*scale}px`,color:"#211714",background:"#f5ae82",fontWeight:600}}>Keep editing</span></div>
    </div>
    <div style={{position:"absolute",bottom:portrait?"8%":"10%",left:"50%",transform:"translateX(-50%)",color:"rgba(255,235,225,.56)",fontSize:15*scale,letterSpacing:".04em"}}>Human-paced typing · review before sending</div>
    <Grain/>
  </SceneBase>;
};
