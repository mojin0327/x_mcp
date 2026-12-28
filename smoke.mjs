import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import assert from 'node:assert/strict';
import {XApiClient} from './dist/x-api.js';
for(const full of [false,true]){
 const env={X_BEARER_TOKEN:'test'};
 if(full) for(const key of ['API_KEY','API_SECRET','ACCESS_TOKEN','ACCESS_TOKEN_SECRET'])env['X_'+key]='test';
 const c=new Client({name:'test',version:'1'});
 await c.connect(new StdioClientTransport({command:process.execPath,args:['dist/index.js'],env}));
 try {
 const names=(await c.listTools()).tools.map(t=>t.name);
 console.log(full,names.length);
 if(!full)assert.deepEqual(names.sort(),['get_timeline','get_tweet','get_user','preview_post','search_tweets']);
 else assert.equal(names.length,37);
 }finally{await c.close()}
}
const x=new XApiClient({bearerToken:'test'});
global.fetch=async(url,opt)=>{
 assert.equal(opt.headers.Authorization,'Bearer test');
 assert.equal(opt.method,'GET');
 assert.equal(new URL(url).searchParams.get('query'),'example');
 return Response.json({data:[{id:'123'}]})
};
assert.equal((await x.searchTweets('example')).result.data[0].id,'123');
await assert.rejects(x.postTweet({text:'test'}),/requires OAuth/);
console.log('OK')
