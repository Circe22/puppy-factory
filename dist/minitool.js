const STORAGE_VERSION=9460;

export function clientVersion(options){
  const env=options&&options.miniToolEnv;
  const value=env&&env.buildVersion;
  if((typeof value!=='number'&&typeof value!=='string')||!/^[1-9]\d{6,}$/.test(String(value)))return null;
  const build=Number(value);
  return Number.isSafeInteger(build)?Math.floor(build/1000):null;
}

function invoke(api,method,options,timeout){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(method+' timed out')),timeout);
    Promise.resolve().then(()=>api[method](options)).then(
      result=>{clearTimeout(timer);resolve(result)},
      error=>{clearTimeout(timer);reject(error)}
    );
  });
}

export function createMiniTool(xhs){
  const api=xhs&&xhs.miniTool;
  const initialOptions=xhs&&xhs.launchOptions;
  const launch=clientVersion(initialOptions)===null&&api&&typeof api.getLaunchOptions==='function'
    ?invoke(api,'getLaunchOptions',{},2000).catch(()=>initialOptions)
    :Promise.resolve(initialOptions);

  async function supports(method,minimum){
    const version=clientVersion(await launch);
    return version!==null&&version>=minimum&&!!api&&typeof api[method]==='function';
  }

  return {
    launch,
    supports,
    async call(method,minimum,options={},timeout=3500){
      if(!await supports(method,minimum))throw new Error(method+' is unavailable');
      const result=await invoke(api,method,options,timeout);
      if(!result||result.errMsg!==method+':ok')throw result||new Error(method+' did not confirm success');
      return result;
    }
  };
}

const MISSING_KEY=/not ?found|not exist|no data|no such|不存在|未找到/i;

function describe(error){
  if(!error)return 'unknown';
  if(typeof error==='string')return error;
  return String(error.errMsg||error.message||error).slice(0,120);
}

function localGet(storage,key){
  try{return storage?storage.getItem(key):undefined}catch(error){return undefined}
}

function localSet(storage,key,data){
  try{storage.setItem(key,data);return storage.getItem(key)===data}catch(error){return false}
}

// 小红书存储优先；只有客户端太旧、没有接口时才退回本机 localStorage（fallback 为空就不退）。
// 还没存过东西时，有的客户端 getStorage 会报「找不到」而不是返回 null，这种当作空。
export function createPreferences(tool,fallback=null){
  const loaded=new Set();
  const writes=new Map();
  const mode=new Map();
  const issues=new Map();
  function parse(raw,validate){
    if(raw===null||raw===undefined||raw==='')return {ok:true,value:null};
    if(typeof raw!=='string')return {ok:false,value:null};
    try{
      const value=JSON.parse(raw);
      return validate(value)?{ok:true,value}:{ok:false,value:null};
    }catch(error){
      return {ok:false,value:null};
    }
  }
  function useLocal(key,validate,reason){
    issues.set(key,reason);
    if(!fallback)return {ok:false,value:null};
    const raw=localGet(fallback,key);
    if(raw===undefined)return {ok:false,value:null};
    const record=parse(raw,validate);
    if(record.ok){mode.set(key,'local');loaded.add(key)}
    return record;
  }
  return {
    issue(key){return issues.get(key)||''},
    source(key){return mode.get(key)||''},
    async read(key,validate){
      loaded.delete(key);
      mode.delete(key);
      issues.delete(key);
      let result;
      try{
        if(!await tool.supports('getStorage',STORAGE_VERSION)){
          const version=clientVersion(await tool.launch);
          return useLocal(key,validate,'client '+(version===null?'unknown':version));
        }
        result=await tool.call('getStorage',STORAGE_VERSION,{key});
      }catch(error){
        const reason=describe(error);
        // 新版客户端偶发失败时不退回本机：免得把小红书里的收藏看成空的
        if(!MISSING_KEY.test(reason)){issues.set(key,reason);return {ok:false,value:null}}
        result={data:null};
      }
      let record=parse(result.data,validate);
      if(!record.ok){issues.set(key,'bad data');return record}
      if(record.value===null&&fallback){
        // 以前退回本机存过的，搬回小红书存储（下一次写入时落进去）
        const local=parse(localGet(fallback,key),validate);
        if(local.ok&&local.value!==null)record=local;
      }
      mode.set(key,'xhs');
      loaded.add(key);
      return record;
    },
    write(key,value){
      const data=JSON.stringify(value);
      const previous=writes.get(key)||Promise.resolve();
      const write=previous.then(async()=>{
        if(!loaded.has(key))return false;
        if(mode.get(key)==='local')return localSet(fallback,key,data);
        try{
          await tool.call('setStorage',STORAGE_VERSION,{key,data});
          return true;
        }catch(error){
          issues.set(key,describe(error));
          return false;
        }
      });
      writes.set(key,write);
      return write;
    }
  };
}

export function topInset(info){
  if(!info)return 0;
  const safe=info.safeArea&&info.safeArea.top;
  const menus=info.menuButtons||{};
  const visible=rect=>rect&&rect.width>0&&rect.height>0&&Number.isFinite(rect.bottom);
  const buttons=visible(menus.capsule)?[menus.capsule]:[menus.back,menus.me,menus.share].filter(visible);
  const floor=Number.isFinite(safe)?Math.max(0,safe):0;
  const bottom=buttons.reduce((max,rect)=>Math.max(max,rect.bottom),floor);
  return bottom>0?bottom+8:0;
}
