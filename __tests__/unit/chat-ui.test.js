'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {createChat} = require('../../lib/table-chat');
const source = fs.readFileSync(path.resolve(__dirname, '../../public/chat.js'), 'utf8');

function setup(custom) {
  const elements = {};
  function node() {
    return {
      children: [], hidden:true, scrollTop:0, clientHeight:60,
      get scrollHeight() { return this.children.length * 20; },
      append(...children) { this.children.push(...children); },
      prepend(...children) { this.children.unshift(...children); },
      replaceChildren() { this.children = []; },
      closest: () => ({classList:{contains:()=>false}}),
      setAttribute:jest.fn(), scrollIntoView:jest.fn(),
    };
  }
  const document = {getElementById: id => elements[id] ||= node(),
    createElement: node, createTextNode:textContent => ({textContent})};
  const state = {youId:'me',players:[{id:'me'}]};
  const ui = {document,state,POKERPLS_CUSTOM:custom};
  vm.runInNewContext(source,ui);
  const callbacks = {};
  const chat = createChat();
  const socket = {
    connected:true, get volatile(){return this;}, timeout(){return this;},
    on(event,cb){callbacks[event] = cb;},
    emit:jest.fn((event,data,cb) => {
      if (event === 'chat:history') return cb(null,chat.history(data));
      const {message,error} = chat.send({id:'me',name:'Me'},data.text);
      if (message) callbacks['chat:message'](message);
      cb(null,{error});
    }),
  };
  const view = ui.bindChat(socket);
  const message = i => chat.send({id:'p' + i,name:'<Sam>'},'Hi ' + i).message;
  return {elements,view,callbacks,state,socket,message};
}

test('transcript pages retain scroll position and deduplicate reconnects', () => {
  const {elements,view,callbacks,state,socket,message} = setup();
  for (let i=1;i<=51;i++) message(i);
  view.update(state);
  const {chatOlder,chatLog,chatToggle,chatBadge,chatInput} = elements;
  expect(chatLog.children).toHaveLength(50);
  chatToggle.onclick();
  chatLog.scrollTop = 0;
  chatOlder.onclick();
  expect(chatLog.scrollTop).toBe(20);
  expect(chatOlder.hidden).toBe(true);
  const next = message(52);
  callbacks['chat:message'](next);
  callbacks['chat:message'](next);
  expect(chatLog.children).toHaveLength(52);
  expect(chatLog.scrollTop).toBe(20);
  expect(chatBadge.textContent).toBe('1');
  chatInput.value = 'pending';
  socket.connected = false;
  callbacks.disconnect();
  for (let i=53;i<=110;i++) message(i);
  socket.connected = true;
  view.update(state);
  expect(chatLog.children).toHaveLength(110);
  expect(chatInput.value).toBe('pending');
  expect(chatLog.children[109].children.map(n=>n.textContent)).toEqual(['<Sam>', '  Hi 110']);
  view.update({...state, ended:true});
  expect(chatInput.value).toBe('');
  expect(chatLog.children).toHaveLength(0);
  expect(chatToggle.hidden).toBe(true);
});

test('no offline send or automatic replay, literal text, unread count and immediate revocation', () => {
  const {elements,view,callbacks,state,socket,message} = setup();
  view.update(state);
  const {chatLog,chatInput,chatSend,chatBadge,chatForm,chatToggle} = elements;
  const submit = () => chatForm.onsubmit({preventDefault(){}});
  callbacks['chat:message'](message(1));
  expect(chatBadge.textContent).toBe('1');
  chatToggle.onclick();
  expect(chatBadge.hidden).toBe(true);
  chatInput.value = '<br> 💜';
  view.update(state);
  callbacks.disconnect();
  expect(chatSend.disabled).toBe(true);
  submit();
  view.update(state);
  expect(chatLog.children).toHaveLength(1);
  expect(chatInput.value).toBe('<br> 💜');
  submit();
  expect(chatLog.children[1].children[1].textContent).toBe('  <br> 💜');
  expect(chatInput.value).toBe('');
  expect(socket.emit.mock.calls.filter(([name])=>name==='chat:send')).toHaveLength(1);
  state.players[0].leaving = true;
  view.update(state);
  callbacks['chat:message'](message(2));
  expect(chatLog.children).toHaveLength(0);
});

test('quick chat sends through chat:send while preserving a typed draft and clears on revoke', () => {
  const {elements,view,callbacks,state,socket} = setup();
  const {quickChat,chatInput,chatLog} = elements;
  view.setQuickChat(['Nice hand', 'Good luck'], 'Lines');
  expect(quickChat.hidden).toBe(false);
  const [,first] = quickChat.children;
  expect(first.disabled).toBe(true);
  view.update(state);
  expect(first.disabled).toBe(false);
  chatInput.value = 'half typed';
  first.onclick();
  expect(chatInput.value).toBe('half typed');
  expect(chatLog.children[0].children[1].textContent).toBe('  Nice hand');
  callbacks.disconnect();
  expect(first.disabled).toBe(true);
  first.onclick();
  expect(socket.emit.mock.calls.filter(([name])=>name==='chat:send')).toHaveLength(1);
  view.setQuickChat([], '');
  expect(quickChat.hidden).toBe(true);
  expect(chatInput.value).toBe('half typed');
});
