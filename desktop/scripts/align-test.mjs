import {test} from 'node:test'
import assert from 'node:assert/strict'
import {alignWords, cues} from '../src/main/video/align.ts'

test('Lange Satzpause vor „Immer“ statt kurzer Atempause',()=>{
 const w=alignWords('Normalerweise schickt sie sieben Blumen und einen Delfin. Immer sieben.'.split(' '),[{start:.23,end:3.8},{start:3.98,end:4.29},{start:5.23,end:5.84}],5.88)
 assert.equal(w[7].end,4.29)
 assert.equal(w[8].start,5.23)
})
test('Kein einzelnes Schlusswort, kein Textverlust',()=>{
 const words='Hätte ich mehr Kuchen essen sollen?'.split(' ').map((text,i)=>({text,start:i,end:i+1}))
 assert.deepEqual(cues(words),[{text:'Hätte ich mehr Kuchen',start:0,end:4},{text:'essen sollen?',start:4,end:6}])
 assert.deepEqual(cues([]),[])
})
