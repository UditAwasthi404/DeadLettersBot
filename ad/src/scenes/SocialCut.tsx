import React from "react";
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from "remotion";
import { theme } from "../theme";
import { Headline, SceneBase, Glow, KittyImage, Grain, clamp } from "../components/SceneBase";
import { ScreenFrame } from "../components/ScreenFrame";
import { Mark } from "../components/Mark";
import { useDesign } from "../components/useDesign";

const slides=["It sees.","It types like you.","It asks first.","It checks its work.","It lives on your desktop."];
const Slide:React.FC<{index:number}> = ({index})=>{
  const f=useCurrentFrame();const {width,portrait,scale}=useDesign();
  const tone=["#15152a","#291711","#181426","#0c1b15","#25141e"][index];
  const title=slides[index]; const a=interpolate(f,[0,18],[0,1],clamp); const b=interpolate(f,[132,150],[1,0],clamp);
  return <SceneBase background={tone}>
    <Glow color={["#6466e4","#f5ae82","#b4a7f5","#75d4ab","#df8bad"][index]} size={width*.9} top="64%" opacity={.2}/>
    <div style={{position:"absolute",top:portrait?"11%":"13%",left:"50%",width:"88%",transform:`translateX(-50%) translateY(${(1-a)*20*scale}px)`,opacity:a*b}}><Headline size={portrait?68:100}>{title}</Headline></div>
    {index===0&&<div style={{position:"absolute",left:"50%",top:"54%",width:"84%",transform:"translate(-50%,-50%)",opacity:a*b}}><ScreenFrame width="100%"/><Mark label="e1" x="29%" y="30%" from={25} scale={scale}/><Mark label="e2" x="68%" y="56%" from={42} scale={scale}/></div>}
    {index===1&&<div style={{position:"absolute",left:"50%",top:"57%",width:"78%",transform:"translate(-50%,-50%)",opacity:a*b,borderRadius:20*scale,padding:28*scale,background:"rgba(255,255,255,.08)",border:"1px solid rgba(255,255,255,.17)",fontSize:21*scale,lineHeight:1.6}}>Weekend plans <span style={{color:"#ffd5c0"}}>quiet cabin by the lake</span><div style={{height:2,marginTop:20,background:"#f5ae82",width:`${Math.min(95,Math.floor(f/1.15))}%`}}/></div>}
    {index===2&&<div style={{position:"absolute",left:"50%",top:"56%",width:"84%",transform:"translate(-50%,-50%)",opacity:a*b}}><KittyImage size={170*scale} style={{margin:"0 auto 10px"}}/><div style={{display:"flex",gap:8*scale,justifyContent:"center",padding:18*scale,borderRadius:18*scale,background:"rgba(24,22,34,.92)",border:"1px solid rgba(217,209,255,.22)",fontSize:14*scale}}>{["Approve","Deny","Take over"].map((v,i)=><span key={v} style={{padding:`10px ${13*scale}px`,borderRadius:11*scale,background:i===0?"#b4a7f5":"rgba(255,255,255,.08)",color:i===0?"#191622":"#e8e5ef"}}>{v}</span>)}</div></div>}
    {index===3&&<div style={{position:"absolute",left:"50%",top:"55%",width:"78%",transform:"translate(-50%,-50%)",opacity:a*b}}>{["Elements found","Fields filled","Result checked"].map((v,i)=><div key={v} style={{padding:`19px ${20*scale}px`,marginBottom:8*scale,borderRadius:12*scale,background:"rgba(255,255,255,.075)",fontSize:19*scale,color:"#e5f8ec"}}>✓　{v}</div>)}</div>}
    {index===4&&<div style={{position:"absolute",left:"50%",top:"58%",transform:"translate(-50%,-50%)",opacity:a*b}}><KittyImage size={300*scale}/><div style={{position:"absolute",right:-50*scale,top:15*scale,padding:`12px ${17*scale}px`,borderRadius:"18px 18px 18px 4px",background:"#f5f3f8",color:"#25212e",fontSize:17*scale,whiteSpace:"nowrap"}}>Ready when you are.</div></div>}
    <div style={{position:"absolute",bottom:"8%",width:"100%",textAlign:"center",fontSize:12*scale,letterSpacing:".16em",color:"rgba(255,255,255,.52)"}}>NIMBUS KITTY　·　A LITTLE HELP, RIGHT THERE</div>
  </SceneBase>;
};

export const SocialCut:React.FC=()=>{
 const f=useCurrentFrame();const {width,height,portrait,scale}=useDesign();
 const outro=interpolate(f,[780,900],[0,1],clamp);
 return <>
   <Audio src={staticFile("audio/nimbus-bed.wav")} startFrom={1100} volume={(frame)=>interpolate(frame,[0,30,840,900],[0,.52,.52,0],clamp)}/>
   <Sequence from={300} durationInFrames={150}><Audio src={staticFile("audio/nimbus-bed.wav")} startFrom={2051} volume={.52}/></Sequence>
   <Sequence from={0} durationInFrames={150}><Slide index={0}/></Sequence>
   <Sequence from={150} durationInFrames={150}><Slide index={1}/></Sequence>
   <Sequence from={300} durationInFrames={150}><Slide index={2}/></Sequence>
   <Sequence from={450} durationInFrames={150}><Slide index={3}/></Sequence>
   <Sequence from={600} durationInFrames={180}><Slide index={4}/></Sequence>
   <SceneBase background="#050508" style={{opacity:outro}}>
     <Glow size={width*.7} top="50%" opacity={.24*outro}/>
     <div style={{position:"absolute",left:"50%",top:"48%",width:"90%",transform:"translate(-50%,-50%)",textAlign:"center"}}><KittyImage size={180*scale} style={{margin:"0 auto 22px",transform:`scale(${.8+outro*.2})`}}/><Headline size={portrait?72:102}>Nimbus Kitty.</Headline><div style={{fontSize:18*scale,color:"#c5c2ce",marginTop:16*scale}}>Your computer, on autopilot.</div></div>
   </SceneBase>
   <Grain/>
 </>;
};
