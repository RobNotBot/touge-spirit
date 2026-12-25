/** Audio focus policy for Walkies only. The system can reduce/pause external
 * apps if it exposes Audio Session; a page cannot write another app's volume. */
export interface BrowserAudioSession {type:string}
export interface DuckableMedia {volume:number;paused:boolean;muted:boolean}
interface FocusState {enabled:boolean;participating:boolean;speaking:boolean;capturing:boolean;now:number}
interface FocusEnvironment {session?:BrowserAudioSession;media:readonly DuckableMedia[];allowSession:boolean}
export const DUCK_FACTOR=.30;
const RELEASE_MS=380;

export class MusicFocus {
 private until=0;
 private saved=new Map<DuckableMedia,{original:number;applied:number}>();
 private owned?:{session:BrowserAudioSession;previous:string;applied:string};
 private contended=false;

 update(state:FocusState,environment:FocusEnvironment):boolean{
  if(!state.enabled||!state.participating){
   this.reset();return false;
  }
  if(state.speaking)this.until=state.now+RELEASE_MS;
  const active=state.speaking||state.now<this.until;
  if(active)this.duck(environment.media);else this.restoreMedia();
  // Let the browser/OS choose a compatible capture mode during actual TX.
  // Request non-exclusive transient focus only for incoming voice.
  if(state.speaking&&!state.capturing&&!this.contended&&environment.allowSession&&environment.session){
   this.setSession(environment.session,'transient');
  }else this.restoreSession();
  return active;
 }

 private duck(media:readonly DuckableMedia[]){
  for(const el of media){
   if(el.paused||el.muted||this.saved.has(el))continue;
   try{
    const original=el.volume,applied=original*DUCK_FACTOR;
    if(original===0)continue;
    el.volume=applied;
    // The volume property is read-only on some mobile implementations.
    if(Math.abs(el.volume-applied)<.001)this.saved.set(el,{original,applied});
   }catch{}
  }
 }
 private restoreMedia(){
  for(const [el,v] of this.saved){
   try{if(Math.abs(el.volume-v.applied)<.001)el.volume=v.original}catch{}
  }
  this.saved.clear();
 }
 private setSession(session:BrowserAudioSession,mode:string){
  if(this.owned&&this.owned.session!==session)this.restoreSession();
  try{
   if(this.owned&&session.type!==this.owned.applied){
    // Another feature changed the document session. Do not fight its choice.
    this.owned=undefined;this.contended=true;return;
   }
   if(this.owned?.applied===mode)return;
   const previous=this.owned?.previous??session.type;
   session.type=mode;
   if(session.type===mode)this.owned={session,previous,applied:mode};
  }catch{}
 }
 private restoreSession(){
  const o=this.owned;this.owned=undefined;
  if(o)try{if(o.session.type===o.applied)o.session.type=o.previous}catch{}
 }
 reset(){this.until=0;this.contended=false;this.restoreMedia();this.restoreSession()}
}
