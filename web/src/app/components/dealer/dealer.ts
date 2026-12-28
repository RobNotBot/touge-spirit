import {TemplateRef,afterNextRender,DestroyRef,Component,ChangeDetectionStrategy,inject,signal,computed,viewChild,ElementRef,effect,untracked} from '@angular/core';
import {PassService} from '../../services/pass.service';

interface Ad { category:string;
 id:string; mine:boolean; alias:string; state:string; photos:string[];
 brand:string;model:string;year:string;km:string;power:string;city:string;kind:string;
 price:string;business:string;description:string;contact:string;fuel:string;gear:string;
}
const normalize=(s:string)=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
@Component({selector:'app-dealer',templateUrl:'./dealer.html',styleUrl:'./dealer.css',changeDetection:ChangeDetectionStrategy.OnPush})
export class Dealer {
 teaser=viewChild<TemplateRef<unknown>>('teaser');
 category=signal(''); slide=signal(0); paused=signal(false);
 featured=computed(()=>this.ads().filter(a=>a.state==='active'&&a.category==='Vehículos').slice(0,10));
 featuredAd=computed(()=>this.featured()[this.slide()%this.featured().length]);
 next(){this.slide.update(i=>i+1);}
 choose(c:string){this.category.set(c);this.reset(false);this.top();}
 pass=inject(PassService);
 box=viewChild.required<ElementRef<HTMLDialogElement>>('box');
 visible=signal(false); busy=signal(false); error=signal('');
 ads=signal<Ad[]>([]); mine=signal(false); selected=signal<Ad|null>(null);
 editing=signal(false); photos=signal<string[]>([]); index=signal(0);
 search=signal(''); max=signal(''); sort=signal(''); year=new Date().getFullYear()+1;
 fmt=new Intl.NumberFormat('es-ES',{useGrouping:true});
 list=computed(()=>{
   const words=normalize(this.search().trim()).split(/\s+/);
   const rows=this.ads().filter(a=>(this.mine()?a.mine:a.state==='active'&&(!this.category()||a.category===this.category()))&&(!this.max()||+a.price<=+this.max())&&
    words.every(w=>normalize([a.brand,a.model,a.city,a.year,a.fuel,a.gear,a.business,a.alias,a.kind].join(' ')).includes(w)));
   return this.sort()?rows.sort((a,b)=>this.sort()==='km'?+a.km-+b.km:+a.price-+b.price):rows;
 });
 private uploads:string[]=[];
 constructor(){
   const destroy=inject(DestroyRef);
   afterNextRender(()=>{
     void this.pass.start();
     const timer=setInterval(()=>{if(!this.paused()&&!this.visible()&&!document.hidden&&!matchMedia('(prefers-reduced-motion: reduce)').matches)this.next();},5000);
     destroy.onDestroy(()=>clearInterval(timer));
   });
   effect(()=>{
     if(!this.visible()&&untracked(()=>this.ads().length))return;
     const status=this.pass.status();this.pass.userId();
     if(status==='ready')untracked(()=>void this.reload());
     else if(status!=='loading')this.error.set('No se pudo conectar al catálogo.');
   });
 }
 open(a?:Ad){
   this.selected.set(null);this.editing.set(false);this.category.set(a?.category??"");if(a)this.show(a);
   this.reset(false);this.visible.set(true);void this.pass.start();
   this.box().nativeElement.showModal();this.top();
 }
 top(){this.box().nativeElement.scrollTop=0;}
 close(){if(!this.busy()){this.visible.set(false);this.selected.set(null);this.back();this.box().nativeElement.close();}}
 reset(mine:boolean){this.mine.set(mine);this.search.set('');this.sort.set('');this.max.set('');}
 back(){
   if(this.uploads.length)void this.pass.removePhotos(this.uploads.splice(0));
   if(this.editing())this.editing.set(false);else if(this.selected())this.selected.set(null);else this.choose('');
   this.error.set('');this.top();
 }
 async reload(){
   this.busy.set(true);this.error.set('');
   const r=await this.pass.call<{ads:Ad[]}>('ts_dealer_api',{op:'list',p:{}});
   if(r.ok)this.ads.set(r.ads??[]);else this.error.set(r.error);
   this.busy.set(false);
 }
 show(a:Ad){this.selected.set(a);this.index.set(0);this.top();}
 edit(){if(this.selected())this.category.set(this.selected()!.category);this.photos.set(this.selected()?.photos??[]);this.editing.set(true);this.top();}
 link(c:string){return c.startsWith('@')?'https://www.instagram.com/'+c.slice(1)+'/':'https://wa.me/'+(c.startsWith('+')?c.slice(1):'34'+c);}
 remove(s:string){this.photos.update(p=>p.filter(x=>x!==s));}
 cover(s:string){this.photos.update(p=>[s,...p.filter(x=>x!==s)]);}
 async add(input:HTMLInputElement){
   const files=Array.from(input.files??[]);input.value='';
   if(files.length+this.photos().length>8){this.error.set('Máximo 8 fotos.');return;}
   this.busy.set(true);this.error.set('');
   try{
     for(const file of files){
       if(file.size>20000000)throw Error('Máximo 20 MB por foto.');
       const img=await createImageBitmap(file);
       try{
         const resize=(n:number)=>new Promise<Blob>((resolve,reject)=>{
           const c=document.createElement('canvas'),ratio=Math.min(1,n/Math.max(img.width,img.height));
           c.width=Math.max(1,Math.round(img.width*ratio));c.height=Math.max(1,Math.round(img.height*ratio));
           c.getContext('2d')!.drawImage(img,0,0,c.width,c.height);
           c.toBlob(b=>b&&b.type==='image/webp'?resolve(b):reject(Error('No se pudo convertir la foto.')),'image/webp',.84);
         });
         const r=await this.pass.uploadPhoto({640:await resize(640),1400:await resize(1400)});
         if(!r.src)throw Error(r.error);
         this.uploads.push(r.src);this.photos.update(p=>[...p,r.src!]);
       }finally{img.close();}
     }
   }catch(e){this.error.set(e instanceof Error&&!(e instanceof DOMException)?e.message:'Prueba con una foto JPG o PNG.');}
   finally{this.busy.set(false);}
 }
 save(form:HTMLFormElement){
   if(!this.photos().length){this.error.set('Añade al menos una foto.');return;}
   const data:Record<string,string>={};
   new FormData(form).forEach((v,k)=>data[k]=String(v).trim());
   data['contact']=data['contact'].replace(/[\s-]/g,'');
   if(data['kind']==='Particular')data['business']='';
   void this.change('save',{...data,category:this.category(),photos:this.photos()});
 }
 async change(op:string,car?:object){
   if(this.busy())return;
   this.busy.set(true);
   const r=await this.pass.call<{id:string}>('ts_dealer_api',{op,p:{id:this.selected()?.id??null,car}});
   if(!r.ok){this.error.set(r.error);this.busy.set(false);return;}
   this.uploads=this.uploads.filter(x=>!this.photos().includes(x));
   // Al guardar, las fotos que se han quitado del anuncio se borran del almacenamiento
   if(op==='save'){const gone=(this.selected()?.photos??[]).filter(x=>!this.photos().includes(x));if(gone.length)void this.pass.removePhotos(gone);}
   this.back();this.selected.set(null);this.reset(true);await this.reload();
 }
}