import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNames, validName } from '../src/roster.ts';
test('tabulation : noms et prénoms composés',()=>{
  assert.deepEqual(parseNames('DE LA TESTE\tAnne Marie\r\nFICTIF\tJean-Paul'),[
    {lastName:'DE LA TESTE',firstName:'Anne Marie'},{lastName:'FICTIF',firstName:'Jean-Paul'}]);
});
test('CSV : entête, BOM, point-virgule et guillemets',()=>{
  assert.deepEqual(parseNames('\uFEFFPrénom;Nom\n"Anne; Marie";"Nom composé"'),[{lastName:'Nom composé',firstName:'Anne; Marie'}]);
});
test('virgule : guillemets et entête',()=>{
  assert.deepEqual(parseNames('Nom,Prénom\n"Fictif, Exemple",Alex'),[{lastName:'Fictif, Exemple',firstName:'Alex'}]);
});
test('une seule colonne : pas de déduction des noms composés',()=>{
  const results=parseNames('DE LA TESTE Anne Marie\nFICTIF Alex');
  assert.equal(results[0].lastName,'DE LA TESTE Anne Marie');
  assert.equal(results[0].firstName,'');
  assert.equal(results.every(validName),false);
});
test('champ vide initial préservé et ordre inverse',()=>{
  assert.deepEqual(parseNames('\tAlex'),[{lastName:'',firstName:'Alex'}]);
  assert.deepEqual(parseNames('Alex\tFictif','firstLast'),[{lastName:'Fictif',firstName:'Alex'}]);
});
test('homonymes distincts dans une liste et pas de données invalides',()=>{
  const result=parseNames('Exemple;Camille\nExemple;Camille');
  assert.equal(result.length,2);
  assert.ok(result.every(validName));
  assert.throws(()=>parseNames('Exemple;Camille;Autre'));
  assert.throws(()=>parseNames('"Exemple;Camille'));
  assert.ok(!validName({lastName:'A\nB',firstName:'C'}));
});
