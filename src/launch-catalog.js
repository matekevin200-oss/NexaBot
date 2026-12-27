'use strict';
// Stable release IDs. Changing an ID is a new, initially locked release.
const catalog=[
  ['sync','SYNC','#59d9ff','Közös időpont','Find a time','Jelöljétek meg, mikor értek rá. A legjobb időpontból naptármeghívó készülhet.','Pick available times, see the best overlaps and export a calendar invite.'],
  ['balance','BALANCE','#ada0ff','Csapatsorsoló','Team draft','Játékstílus és tapasztalat alapján kiegyenlített csapatok közös játékra.','Build balanced teams based on experience and preferred play style.'],
  ['mentor','MENTOR','#55eac0','Mentorpárok','Mentor matching','Találj tanulót vagy mentort közös érdeklődés alapján. Mindketten döntötök a párosításról.','Find a mentor or learner by skill with mutual approval.'],
  ['quest','QUEST','#ffc575','Közös kihívás','Group challenge','Saját feladatlista, közös cél és élő haladás. Minden teljesített lépés számít.','Personal checklists contribute to a shared goal with live progress.'],
  ['radar','RADAR','#f595c8','Hangulatmérő','Community sentiment','Zárt visszajelzések a közösség hangulatáról. Összesítés legalább öt válasz után.','Private feedback on the community. Results after closing with at least five responses.'],
  ['council','COUNCIL','#64b3ff','Rangsorolt szavazás','Ranked voting','Rangsoroljátok az ötleteket. A kiesők szavazatai továbbmennek a következő kedvencekre.','Rank ideas and see how votes transfer through each elimination round.'],
  ['academy','ACADEMY','#a8e079','Szerverakadémia','Server academy','Saját kvíz, azonnali javítás, újrapróbálás és letölthető oklevél.','Custom quiz, instant feedback, retries and a downloadable certificate.'],
  ['mosaic','MOSAIC','#ff9874','Közös pixelkép','Pixel mural','Rajzoljatok együtt egyetlen vászonra. A kész alkotást képként menthetitek el.','Paint a shared canvas together and export the finished image.'],
  ['chronicle','CHRONICLE','#78e3eb','Emlékfal','Milestones','A tagok emlékeket küldhetnek be. A jóváhagyott pillanatokból idővonal épül.','Members submit memories. Moderators curate the server timeline.'],
  ['escape','ESCAPE','#ca9aff','Szabadulószoba','Escape room','Rejtvények, közös zárak, segítségek és időmérés a teljes szervernek.','Create riddles with shared locks, hints and a clock for your whole server.'],
  ['orbit','ORBIT','#60ccff','Csillagközi expedíció','Space expedition','Öt bolygó, szövetséges szerver, útvonalszavazás és személyes csillagútlevél.','Explore five planets with an allied server, vote on routes and collect a star passport.']
].map(([id,name,color,hu,en,detail,info],i)=>({id,name,color,hu,en,detail,info,num:String(i+1).padStart(2,'0')}));
const feature=id=>catalog.find(f=>f.id===id);
const games=catalog.slice(0,-1);
module.exports={catalog,games,feature};
