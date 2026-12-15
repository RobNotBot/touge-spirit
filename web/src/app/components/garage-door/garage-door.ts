import {Component,signal} from '@angular/core';

@Component({
 selector:'app-garage-door',
 template:`<div class="bay" [class.open]="opened()">
 <div class="inside" [attr.inert]="opened()?null:''"><ng-content/></div>
 <button type="button" [attr.aria-expanded]="opened()" (click)="opened.update(toggle)" [attr.aria-label]="opened()?'Cerrar garaje':'Abrir garaje'">
 <span class="door" aria-hidden="true"><b>TOUGE <em>SPIRIT</em></b><small>GARAGE　/　峠</small></span>
 <span class="handle">{{opened()?'⌄　Cerrar garaje':'⌃　Abrir garaje'}}</span>
 </button></div>`,
 styles:[`
 :host{display:block;margin:14px auto 0}
 .bay{position:relative;overflow:hidden;border:4px solid #252b35;border-top:7px solid #343943;border-radius:9px;background:#070a10;isolation:isolate}
 .inside{max-height:174px;min-height:174px;overflow:hidden;padding-top:34px;box-sizing:border-box;transition:max-height .5s ease .42s}
 .open .inside{max-height:100000px;transition:none}
 button{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;background:#11151b;color:white;cursor:pointer;transition:transform .85s cubic-bezier(.45,0,.2,1);z-index:1}
 .open button{transform:translateY(calc(-100% + 34px))}
 button:focus-visible .handle{outline:2px solid #89bfff;outline-offset:-3px}
 .door{display:grid;align-content:center;justify-items:center;position:absolute;inset:0 0 34px;background:linear-gradient(90deg,#000a,transparent 9%,#fff1 48%,transparent 91%,#000a),repeating-linear-gradient(#464b53 0,#292e36 2px,#1c2128 17px,#080a0d 18px,#101318 20px);box-shadow:inset 0 10px 20px #000b}
 b{font:italic 1000 clamp(21px,5vw,32px) system-ui;letter-spacing:-1px;text-shadow:0 2px 3px #000}
 em{color:#b4bfce}
 small{font:700 10px system-ui;letter-spacing:4px;color:#dbe0e6}
 .handle{display:grid;place-items:center;position:absolute;bottom:0;width:100%;height:34px;background:linear-gradient(#252a30,#11151b);border-top:2px solid #788395;font:700 11px system-ui;text-transform:uppercase;letter-spacing:1.6px}
 @media(prefers-reduced-motion:reduce){button,.inside{transition:none}}
 `]
})
export class GarageDoor {
 readonly opened=signal(false);
 readonly toggle=(value:boolean)=>!value;
}
