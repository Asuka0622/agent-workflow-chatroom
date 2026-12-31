const {workBuddyEntry,workBuddyEnv}=require('../server/workBuddy.ts');
const {spawnSync}=require('node:child_process');
workBuddyEntry().then(entry=>{
  if(!entry)throw Error('未安装交互版 CodeBuddy，请先运行 npm run workbuddy:setup');
  console.log('请按 CodeBuddy 提示登录。如果已进入对话，可输入 /login。完成后回聊天室刷新模型。');
  const result=spawnSync(process.execPath,[entry,'--tools','','--strict-mcp-config','--setting-sources','user'],{
    cwd:require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'rinne-login-')),
    env:workBuddyEnv(),stdio:'inherit',shell:false
  });
  if(result.error)throw result.error;
  process.exitCode=result.status??1;
});
