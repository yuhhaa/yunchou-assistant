<script setup lang="ts">
import { ref, onBeforeUnmount, watch } from 'vue';
import { request } from '../api/client';
const props = defineProps<{ disabled?: boolean; demo?: boolean }>();
const emit = defineEmits<{ confirmed: [text: string]; busy: [value: boolean] }>();
const state = ref<'idle'|'starting'|'recording'|'loading'|'review'>('idle');
const error = ref(''); const draft = ref(''); const seconds = ref(0);
let stream: MediaStream | undefined; let context: AudioContext | undefined;
let source: MediaStreamAudioSourceNode | undefined; let processor: ScriptProcessorNode | undefined;
let chunks: Float32Array[] = []; let count = 0; let timer: ReturnType<typeof setInterval> | undefined;
let cancelled = false; let controller: AbortController | undefined;
function release() {
  clearInterval(timer); processor?.disconnect(); source?.disconnect();
  if(processor) processor.onaudioprocess = null;
  stream?.getTracks().forEach(t => t.stop()); stream = undefined;
  void context?.close(); context = undefined;
}
function cancel() { cancelled = true; controller?.abort(); release(); chunks=[]; draft.value='';state.value='idle';emit('busy',false); }
watch(() => props.disabled, value => { if(value) cancel(); });
onBeforeUnmount(cancel);
async function start() {
  if(props.disabled) return;
  error.value=''; cancelled=false; state.value='starting'; emit('busy',true);
  try {
    if(!navigator.mediaDevices?.getUserMedia) throw new Error('当前浏览器不支持录音，请使用HTTPS或本机地址。');
    const acquired = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}});
    if(cancelled) { acquired.getTracks().forEach(t=>t.stop()); return; }
    stream=acquired; context = new AudioContext(); await context.resume();
    if(cancelled) return;
    chunks=[];count=0;seconds.value=0;
    source=context.createMediaStreamSource(stream);processor=context.createScriptProcessor(4096,1,1);
    const limit=context.sampleRate*30;
    processor.onaudioprocess=e=>{if(state.value!=='recording')return;const data=e.inputBuffer.getChannelData(0).slice(0,Math.max(0,limit-count));chunks.push(data);count+=data.length;};
    source.connect(processor);processor.connect(context.destination);state.value='recording';
    timer=setInterval(()=>{seconds.value++;if(seconds.value>=30)void stop();},1000);
  } catch(e) { release();state.value='idle';emit('busy',false);error.value=e instanceof DOMException && e.name==='NotAllowedError'?'麦克风权限未开启，请授权后重试或输入文字。':e instanceof Error?e.message:'录音失败，请输入文字。'; }
}
async function stop() {
  if(state.value!=='recording')return;
  const rate=context!.sampleRate; const samples=new Float32Array(count);let offset=0;
  chunks.forEach(c=>{samples.set(c,offset);offset+=c.length;}); release();chunks=[];
  state.value='loading';controller=new AbortController();
  try {
    const length=Math.floor(samples.length*16000/rate);
    if(length<1600)throw new Error('录音过短，请重新录制。');
    const buffer=new ArrayBuffer(44+length*2);const v=new DataView(buffer);
    const str=(at:number,s:string)=>{for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));};
    str(0,'RIFF');v.setUint32(4,36+length*2,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,length*2,true);
    for(let i=0;i<length;i++){const from=Math.floor(i*rate/16000),to=Math.max(from+1,Math.floor((i+1)*rate/16000));let sum=0;for(let j=from;j<to&&j<samples.length;j++)sum+=samples[j]!;const s=Math.max(-1,Math.min(1,sum/(to-from)));v.setInt16(44+i*2,s*(s<0?32768:32767),true);}
    let binary='';new Uint8Array(buffer).forEach(b=>binary+=String.fromCharCode(b));
    const result=await request<{text:string}>('/speech/transcriptions',{audio:btoa(binary)},undefined,controller.signal);
    if(cancelled)return; draft.value=result.text;state.value='review';
  } catch(e) { if(!cancelled){state.value='idle';error.value=e instanceof Error?e.message:'转写失败，请重试或输入文字。';} }
  finally{if(!cancelled)emit('busy',state.value==='review');}
}
function confirm(){if(!draft.value.trim())return;emit('confirmed',draft.value.trim());cancel();}
</script>
<template>
  <section class="voice-input" aria-label="语音上报">
    <button v-if="state==='idle'" type="button" :disabled="disabled||demo" @click="start">语音输入</button>
    <template v-else-if="state==='recording'"><span role="status">录音中 {{seconds}} / 30 秒</span><button type="button" @click="stop">结束并转写</button></template>
    <span v-else-if="state==='starting'||state==='loading'" role="status">{{state==='starting'?'等待麦克风授权…':'正在转写…'}}</span>
    <button v-if="state!=='idle'" type="button" @click="cancel">取消</button>
    <small v-if="demo">语音识别需登录真实业务后端，演示模式不调用云服务。</small>
    <small v-else>请安全停车后录音，录音将发送华为云识别；确认文字后再提交。</small>
    <p v-if="error" role="alert">{{error}}</p>
    <div v-if="state==='review'"><label>确认识别文字<textarea v-model="draft" maxlength="4000" aria-label="确认识别文字"/></label><button type="button" @click="confirm" :disabled="!draft.trim()">确认并填入输入框</button></div>
  </section>
</template>
<style scoped>
.voice-input{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px;padding:8px 0}.voice-input small,.voice-input div,.voice-input p{width:100%}.voice-input button{padding:6px 10px;border:1px solid currentColor;border-radius:6px;background:transparent;color:inherit;cursor:pointer}.voice-input button:disabled{opacity:.5;cursor:not-allowed}.voice-input textarea{display:block;width:100%;min-height:80px;box-sizing:border-box;color:inherit;background:transparent}.voice-input p{color:#a83a32}
</style>
