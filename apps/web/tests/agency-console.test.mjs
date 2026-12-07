import test from 'node:test';
import assert from 'node:assert/strict';
import {accidentZones, accidentMeta, findAccidentZone} from '../public/agency-console/accident-data.mjs';
import {regionsPage} from '../public/agency-console/regions.mjs';
import {conversation} from '../public/agency-console/conversation-model.mjs';
import {locationPresentation} from '../public/agency-console/case-detail.mjs';

test('2025 Daegu risk markers and list cover all nine districts including Gunwi', () => {
  assert.equal(accidentMeta.zoneCount, 27);
  assert.equal(new Set(accidentZones.map(z => z.id)).size, 27);
  assert.equal(new Set(accidentZones.map(z => z.region)).size, 9);
  assert.ok(accidentZones.some(z => z.region === '군위군'));
  const html = regionsPage(accidentZones, []);
  for (const z of accidentZones) {
    assert.match(z.name, /^대구 /);
    assert.ok(findAccidentZone(z.lat, z.lng));
    assert.ok(html.includes('data-zone="' + z.id + '"'));
  }
  assert.equal(findAccidentZone(37.876, 127.734), null);
  assert.ok(!html.includes('강원'));
});

test('private note is absent from citizen dialogue and public requests await a reply', () => {
  const row = {id:'example', management:{revision:2, history:[
    {note:'운영팀 내부 전달', published:false},
    {id:'sent', published:true, publicKind:'request', publicMessage:'어느 쪽 출입구인가요?', at:'2026-11-24T10:00:00Z'}
  ]}};
  const request = conversation(row);
  assert.equal(request.state, 'waiting');
  assert.equal(request.threadRevision, 2);
  assert.deepEqual(request.messages.map(m => m.body), ['어느 쪽 출입구인가요?']);
  const reply = conversation({...row, reporterCorrection:{note:'남쪽 출입구입니다.',at:'2026-11-24T11:00:00Z'}});
  assert.equal(reply.state, 'needs');
  assert.equal(reply.last.author, 'citizen');
});

test('only provided locations get a map pin and GPS precision is shown as an estimate', () => {
  const point = {lat:37.44983, lng:129.16502};
  const gps = locationPresentation({location:{...point, source:'gps', accuracyM:120.3}});
  assert.equal(new URL(gps.url).searchParams.get('mlat'), '37.449830');
  assert.deepEqual(gps.details, ['기기 GPS', '기기 추정 오차 약 121m']);
  assert.deepEqual(locationPresentation({location:{...point, source:'map', accuracyM:10}}).details, ['제보자가 지도에서 선택']);
  assert.equal(locationPresentation({locationStatus:'pending', location:point}).url, null);
  assert.equal(locationPresentation({origin:'public_board', region:'삼척시'}).url, null);
  assert.equal(locationPresentation({location:{lat:0, lng:129}}).url, null);
});
