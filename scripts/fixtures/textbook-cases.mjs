// Hand-marked on independent Poppler renders. Never compute targets from
// the layout under test. Two ink landmarks must fit; distractors must not.
function sheet(name,width,height)
{
	const point=([x,y])=>[x/width,y/height];
	return (id,page,at,box,exclude,direction)=>{
		const [x,y,r,b]=box;
		return {id,name,page,at:point(at),expected:page+(direction==="previous"?-1:direction==="next"?1:0),
			action:direction?"track":"focus",direction,include:[point([x,y]),point([r,b])],exclude:exclude.map(point)};
	};
}
const H=sheet("hardy",605,880), O=sheet("osgood",570,880);
const h=sheet("hardy",482,700), o=sheet("osgood",454,700);
export const cases=[
	H("H40-hypothesis",40,[290,757],[226,750,376,764],[[216,722],[316,796]]),
	H("H41-difference",41,[292,116],[229,108,371,122],[[212,77],[200,157]]),
	H("H41-quotient",41,[309,221],[168,213,430,227],[[150,180],[154,262]]),
	H("H41-back",41,[309,221],[53,721,480,813],[[334,676]],"previous"),
	H("H40-forward",40,[290,757],[54,76,392,263],[[45,284],[285,357]],"next"),
	O("O45-left-6",45,[151,292],[77,281,204,306],[[356,290],[150,339],[182,254]]),
	O("O45-right-7",45,[402,292],[313,279,493,305],[[133,290],[394,341]]),
	O("O45-left-12",45,[161,435],[76,426,219,454],[[403,435],[157,381]]),
	O("O45-quotient",45,[285,741],[271,727,339,753],[[314,703],[316,789]]),
	O("O46-end",46,[278,145],[230,139,515,149],[[188,114],[182,183]]),
	O("O46-back",46,[278,145],[72,520,358,801],[[73,487],[355,437]],"previous"),
	O("O45-forward",45,[285,741],[53,73,518,147],[[167,182]],"next"),
	O("O46-sum",46,[287,387],[69,234,434,544],[[244,144],[192,585]],"current"),
	O("O47-chain",47,[268,168],[211,135,423,201],[[260,244]],"current"),
	// Separate chapters with running headers, multiple cases, a figure,
	// marginal formula numbers, and inline text between displayed steps.
	h("H172-division",172,[236,231],[75,217,395,246],[[112,174],[120,268]]),
	h("H172-cases",172,[229,371],[170,348,328,417],[[191,492]],"current"),
	h("H173-example",173,[228,376],[190,368,280,379],[[114,350],[142,398]]),
	o("O123-after-graph",123,[215,374],[176,371,274,379],[[222,327],[218,401]]),
	o("O124-before-graph",124,[207,239],[171,235,285,242],[[226,191],[210,292]]),
	o("O169-equation-7",169,[208,167],[45,158,270,178],[[221,94],[175,209]]),
	o("O170-equation-13",170,[235,377],[44,368,258,387],[[237,315],[243,417]]),
	o("O170-equations",170,[235,377],[43,311,255,426],[[202,458]],"current")
];
