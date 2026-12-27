import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createModalRegistry, getTabDestination, registerManagedModal, hasActiveManagedModal } from './src/lib/modalStack.js'

test('Tab wraps edges, redirects external focus and permits normal inner order', () => {
  const panel = {}, a = {}, b = {}, c = {}
  assert.equal(getTabDestination(panel,[a,b,c],a,true),c)
  assert.equal(getTabDestination(panel,[a,b,c],c,false),a)
  assert.equal(getTabDestination(panel,[a,b,c],{},true),c)
  assert.equal(getTabDestination(panel,[a,b,c],b,false),null)
  assert.equal(getTabDestination(panel,[],a,false),panel)
})
test('registry preserves topmost ownership and nested scroll locks', () => {
  const stack = createModalRegistry()
  const first = {panel:{isConnected:true},lockScroll:true}
  const second = {panel:{isConnected:true},lockScroll:false}
  stack.push(first); stack.push(second)
  assert.equal(stack.top(),second); assert.equal(stack.locksScroll(),true)
  second.panel.isConnected=false
  assert.equal(stack.top(),first); assert.equal(stack.last(),second)
  stack.remove(first); assert.equal(stack.locksScroll(),false)
  stack.remove(second); assert.equal(stack.count(),0)
})
test('nested modal Escape ownership, inert background, visual order and focus restoration', t => {
  const doc = { activeElement:null }
  class Node {
    constructor(parent=null) { this.parentElement=parent; this.children=[]; parent?.children.push(this); this.attrs=new Set(); this.style={overflow:''}; this.isConnected=true; this.tabIndex=0; this.scrollTop=0 }
    hasAttribute(k){return this.attrs.has(k)}
    setAttribute(k){this.attrs.add(k)}
    removeAttribute(k){this.attrs.delete(k)}
    getAttribute(k){return this.attrs.has(k)?'':null}
    closest(sel){ if(sel.includes('[inert]') && this.attrs.has('inert'))return this; return this.parentElement?.closest(sel)||null }
    matches(){return false}
    contains(node){return node===this||this.children.some(child=>child.contains(node))}
    querySelector(){return null}
    querySelectorAll(){return this.children}
    getClientRects(){return [1]}
    focus(){doc.activeElement=this}
  }
  doc.body=new Node(); doc.documentElement=new Node(); doc.body.style.overflow='auto'
  const root=new Node(doc.body), trigger=new Node(root), parentOverlay=new Node(doc.body), parentPanel=new Node(parentOverlay), parentButton=new Node(parentPanel), parentLast=new Node(parentPanel)
  const preInert=new Node(doc.body);preInert.setAttribute('inert','')
  doc.activeElement=trigger
  let handler, parentEsc=0, childEsc=0
  const win={addEventListener(name,fn){handler=fn},removeEventListener(){handler=null},getComputedStyle(){return {visibility:'visible'}}}
  const prior={document:globalThis.document,window:globalThis.window,MutationObserver:globalThis.MutationObserver}
  globalThis.document=doc;globalThis.window=win;globalThis.MutationObserver=class{observe(){} disconnect(){}}
  t.after(()=>{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete globalThis[k];else globalThis[k]=v}})
  const key=(key,shiftKey=false)=>{let prevented=false,stopped=false;handler({key,shiftKey,preventDefault(){prevented=true},stopImmediatePropagation(){stopped=true}});return {prevented,stopped}}
  const closeParent=registerManagedModal(parentPanel,()=>({onClose:()=>parentEsc++,returnFocusRef:{current:trigger}}))
  assert.equal(hasActiveManagedModal(),true);assert.equal(root.hasAttribute('inert'),true);assert.equal(doc.activeElement,parentPanel)
  parentLast.focus();assert.deepEqual(key('Tab'),{prevented:true,stopped:true});assert.equal(doc.activeElement,parentButton)
  const childOverlay=new Node(doc.body),childPanel=new Node(childOverlay),childButton=new Node(childPanel)
  parentButton.focus()
  let saving=true
  const closeChild=registerManagedModal(childPanel,()=>({closeOnEscape:!saving,onClose:()=>childEsc++,initialFocusRef:{current:childButton}}))
  assert.equal(parentOverlay.hasAttribute('inert'),true);assert.equal(childOverlay.hasAttribute('inert'),false)
  assert.ok(Number(childOverlay.style.zIndex)>Number(parentOverlay.style.zIndex));assert.equal(doc.activeElement,childButton)
  assert.deepEqual(key('Escape'),{prevented:true,stopped:true});assert.equal(parentEsc,0);assert.equal(childEsc,0)
  saving=false;key('Escape');assert.equal(childEsc,1);assert.equal(parentEsc,0)
  closeChild();assert.equal(childOverlay.style.zIndex,'');assert.equal(doc.activeElement,parentButton);assert.equal(parentOverlay.hasAttribute('inert'),false)
  assert.equal(doc.body.style.overflow,'hidden');key('Escape');assert.equal(parentEsc,1)
  closeParent();assert.equal(parentOverlay.style.zIndex,'');assert.equal(doc.activeElement,trigger);assert.equal(root.hasAttribute('inert'),false)
  assert.equal(preInert.hasAttribute('inert'),true);assert.equal(doc.body.style.overflow,'auto');assert.equal(hasActiveManagedModal(),false)
})
