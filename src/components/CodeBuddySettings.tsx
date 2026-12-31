import React,{useState} from 'react';
import type {ProviderConfig,CodeBuddyLimits,ThinkingLevel,CodeBuddyContext} from '../../shared/types';
import {useI18n} from '../i18n';
import {api} from '../api';
import {RefreshCw} from 'lucide-react';

export function capacityLabel(value:CodeBuddyContext){
  if(typeof value!=='number')return value;
  return value%1000000===0?value/1000000+'M':value%1000===0?value/1000+'K':String(value);
}

export function CodeBuddySettings({provider,limits,loading,error,reload,onSaved}:{
  provider:ProviderConfig; limits?:CodeBuddyLimits;loading:boolean;error:string;
  reload:()=>void;onSaved:(providers:ProviderConfig[])=>void;
}){
  const {tr,isEn}=useI18n();
  const max=limits?.maxInputTokens;
  const presets=limits?.contextOptions??[];
  const initial=provider.codeBuddyContext??'auto';
  const [level,setLevel]=useState<ThinkingLevel>(provider.thinkingLevel??'default');
  const [choice,setSize]=useState<string>();
  const size=choice??(typeof initial==='number'&&!presets.includes(initial)?'custom':String(initial));
  const [custom,setCustom]=useState(typeof initial==='number'?String(initial):'');
  const [busy,setBusy]=useState(false);
  const [failure,setFailure]=useState('');
  const context=size==='auto'||size==='max'?size:Number(size==='custom'?custom:size);
  const invalid=typeof context==='number'&&(!Number.isSafeInteger(context)||context<32000||!max||context>max);
  const labels:Record<string,string>={minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最高'};
  const supported=level==='default'||limits?.efforts.includes(level);
  async function save(){
    setBusy(true);setFailure('');
    try{
      const result=await api.patchProvider(provider.id,{thinkingLevel:level,codeBuddyContext:context});
      onSaved(result.providers);
    }catch(e){setFailure(e instanceof Error?e.message:tr('保存失败','Save failed'))}
    finally{setBusy(false)}
  }
  return <div className="cb-settings" role="group" aria-label={tr('模型参数','Model settings')}>
    <div><strong>{tr('模型参数','Model settings')}</strong>
      <button type="button" className="mini-icon-btn" aria-label={tr('刷新参数','Refresh options')} disabled={busy||loading} onClick={reload}><RefreshCw size={13}/></button></div>
    {loading?<small role="status">{tr('正在读取模型参数…','Loading settings…')}</small>:
      !limits?<small role="alert">{error||tr('未找到此模型，请刷新','Model unavailable. Refresh to retry.')}</small>:
      <>
        <label>{tr('思考强度','Effort')}
          <select disabled={busy} value={level} onChange={e=>setLevel(e.target.value as ThinkingLevel)}>
            <option value="default">{tr('默认','Default')}</option>
            {!supported&&<option value={level} disabled>{tr('请重新选择','Select again')}</option>}
            {limits.efforts.map(v=><option key={v} value={v}>{isEn?v:labels[v]||v}</option>)}
          </select>
        </label>
        <label>{tr('上下文','Context')}
          <select disabled={busy} value={size} onChange={e=>setSize(e.target.value)}>
            <option value="auto">{tr('默认','Auto')}{limits.defaultContext?' · '+capacityLabel(limits.defaultContext):''}</option>
            {presets.filter(n=>n!==limits.defaultContext||initial===n).map(n=><option key={n} value={n}>{capacityLabel(n)}</option>)}
            {max&&(!presets.includes(max)||initial==='max')&&<option value="max">{tr('上限 ','Max ')}{capacityLabel(max)}</option>}
            {max&&max>32000&&<option value="custom">{tr('自定义','Custom')}</option>}
          </select>
        </label>
        {size==='custom'&&<input type="number" aria-label={tr('上下文容量','Context tokens')} min={32000} max={max} step={1} disabled={busy} value={custom} onChange={e=>setCustom(e.target.value)} placeholder="tokens"/>}
        <small>{max?(size==='custom'?'32,000 – ':tr('上限 ','Limit '))+max.toLocaleString()+' tokens':tr('上限未知','Limit unknown')}</small>
        {(invalid||failure)&&<small role="alert">{invalid?tr('请输入范围内的整数','Enter a valid token count'):failure}</small>}
        <div><button type="button" className="btn btn-sm" disabled={busy} onClick={()=>{setLevel('default');setSize('auto');setFailure('')}}>{tr('重置','Reset')}</button>
        <button type="button" className="btn btn-sm btn-ink" disabled={busy||invalid||!supported||(context==='max'&&!max)} onClick={()=>void save()}>{busy?'…':tr('保存','Save')}</button></div>
      </>}
  </div>
}
