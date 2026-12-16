type Point = [number,number];
const position=([lat,lng]:Point)=>({lat,lng});
let loading:Promise<any>|undefined;
let failed=false;
const failures=new Set<()=>void>();
export function watchAuth(fn:()=>void){failures.add(fn);return ()=>failures.delete(fn)}

export async function googleLayer(){
 if(failed)throw Error('Maps authentication');
 if(!loading)loading=(async()=>{
  const res=await fetch('/maps-config.json',{cache:'no-store',signal:AbortSignal.timeout(15000)});
  const {key}=await res.json();
  if(!key)throw Error('Maps unavailable');
  const w=window as any;
  await new Promise<void>((resolve,reject)=>{
   const script=document.createElement('script');
   const timer=setTimeout(()=>reject(Error('Maps timeout')),25000);
   w.tsMapsReady=()=>{clearTimeout(timer);resolve()};
   w.gm_authFailure=()=>{clearTimeout(timer);failed=true;reject(Error('Maps authentication'));for(const fn of failures)fn()};
   script.onerror=()=>{clearTimeout(timer);reject(Error('Maps offline'))};
   script.async=true;
   script.src='https://maps.googleapis.com/maps/api/js?loading=async&language=es&region=ES&libraries=marker&callback=tsMapsReady&key='+encodeURIComponent(key);
   document.head.appendChild(script);
  });
  const g=w.google.maps;
  await Promise.all([g.importLibrary('maps'),g.importLibrary('marker')]);
  if(!g.marker?.AdvancedMarkerElement)throw Error('Maps markers');
  return adapter(g);
 })().catch(e=>{loading=undefined;throw e});
 return loading;
}

// Same operations as the existing Leaflet renderer, with native Google geometry.
function adapter(g:any){
 function item(shape:any){
  const node={
   addTo(group:any){group.add(shape);return node},
   bindTooltip(text:string,opt:any){
    shape.title=text;
    if(opt.permanent){
     const label=document.createElement('span');
     label.textContent=text;
     label.style.cssText='position:absolute;bottom:calc(100% + 4px);left:50%;transform:translateX(-50%);white-space:nowrap;color:white;background:#101a31;padding:4px 8px;border-radius:6px;font:bold 12px system-ui';
     shape.firstElementChild?.appendChild(label);
    }
    return node;
   },
   on(name:string,fn:()=>void){shape.addListener(name,fn);return node},
   getLatLng(){const p=shape.position;return typeof p.lat==='function'?p.toJSON():p}
  };
  return node;
 }
 function marker(p:Point,el:HTMLElement,drag=false,title=''){
  const m=new g.marker.AdvancedMarkerElement({position:position(p),gmpDraggable:drag,title,anchorLeft:'-50%',anchorTop:'-50%'});
  m.append(el);return item(m);
 }
 return {
  map(el:HTMLElement){
   const map=new g.Map(el,{mapId:'DEMO_MAP_ID',center:{lat:36.84,lng:-2.435},zoom:11,gestureHandling:'greedy',streetViewControl:false,fullscreenControl:true,mapTypeControl:false,mapTypeId:'hybrid',tilt:0});
   const groups=new Set<()=>void>();
   const wrapper={
    map,groups,
    setView(p:Point,z:number){map.setCenter(position(p));map.setZoom(z);return wrapper},
    getZoom(){return map.getZoom()??11},
    panTo(p:Point){map.panTo(position(p))},
    fitBounds(points:Point[],opts:any){
     const bounds=new g.LatLngBounds();
     for(const p of points)bounds.extend(position(p));
     g.event.addListenerOnce(map,'idle',()=>{if(map.getZoom()>opts.maxZoom)map.setZoom(opts.maxZoom)});
     map.fitBounds(bounds,25);
    },
    on(name:string,fn:(event:any)=>void){map.addListener(name,(e:any)=>{if(e.latLng)fn({latlng:e.latLng.toJSON()})})},
    remove(){groups.forEach(clear=>clear());g.event.clearInstanceListeners(map);el.replaceChildren()}
   };
   return wrapper;
  },
  layerGroup(){
   const items:any[]=[];let map:any;
   const group={
    addTo(wrapper:any){map=wrapper.map;wrapper.groups.add(group.clearLayers);return group},
    add(shape:any){items.push(shape);if(shape.setMap)shape.setMap(map);else shape.map=map},
    clearLayers(){for(const shape of items.splice(0)){g.event.clearInstanceListeners(shape);if(shape.setMap)shape.setMap(null);else shape.map=null}}
   };
   return group;
  },
  polyline(points:Point[],o:any){
   return item(new g.Polyline({path:points.map(position),clickable:false,strokeColor:o.color,strokeWeight:o.weight,strokeOpacity:o.dashArray?0:o.opacity,zIndex:o.weight===5?2:1,
    icons:o.dashArray?[{icon:{path:'M 0,-1 0,1',strokeOpacity:1,scale:3},offset:'0',repeat:'12px'}]:[]}));
  },
  divIcon(o:any){return o},
  marker(p:Point,o:any){
   const el=document.createElement('div');el.textContent=o.title.replace('Punto ','');
   el.style.cssText='display:grid;place-items:center;width:30px;height:30px;background:#2856e8;color:white;border:2px solid white;border-radius:50%;font:bold 14px system-ui;box-shadow:0 2px 6px #0006';
   return marker(p,el,true,o.title);
  },
  circleMarker(p:Point,o:any){
   const el=document.createElement('div');
   el.style.cssText='position:relative;border-radius:50%;box-shadow:0 1px 5px #0006';
   el.style.width=el.style.height=2*o.radius+'px';el.style.backgroundColor=o.fillColor;el.style.border=o.weight+'px solid white';
   return marker(p,el);
  }
 };
}
