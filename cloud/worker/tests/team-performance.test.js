import test from "node:test";
import assert from "node:assert/strict";
import { summarizeAgentPerformance } from "../src/team-performance.js";

test("verified outcomes produce descriptive rates and sample adequacy", () => {
  const result = summarizeAgentPerformance([{agent_id:"a",name:"Researcher",role:"researcher",status:"active",
    verified_outcomes:5,successes:3,partials:1,failures:1,last_verified_at:"2026-12-27T00:00:00.000Z"}]);
  assert.equal(result.agents[0].successRate,0.6);
  assert.equal(result.agents[0].sampleAdequacy,"minimum_sample_reached");
  assert.equal(result.automaticReassignment,false);
  assert.equal(result.autonomousLearning,false);
});
test("small and empty samples are explicitly insufficient", () => {
  const result=summarizeAgentPerformance([{agent_id:"b",verified_outcomes:2,successes:2},{agent_id:"c"}]);
  assert.equal(result.agents[0].sampleAdequacy,"insufficient_sample");
  assert.equal(result.agents[0].successRate,1);
  assert.equal(result.agents[1].successRate,null);
});
test("malformed and oversized collections are bounded", () => {
  assert.deepEqual(summarizeAgentPerformance("invalid").agents,[]);
  assert.equal(summarizeAgentPerformance(Array.from({length:120},(_,i)=>({agent_id:String(i)}))).agents.length,100);
});
