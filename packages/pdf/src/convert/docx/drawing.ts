/** Pictures and text boxes in Word: DrawingML, inline in the text or anchored to a place on the page. */
import { emu, type LineLook } from "./xml.ts";

const A_PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";

function graphic(rel: string, id: number, name: string, w: number, h: number): string {
  return (
    `<a:graphic><a:graphicData uri="${A_PIC}"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`
  );
}

export interface Placed {
  id: number;
  name: string;
  /** Points. */
  width: number;
  height: number;
}

export function inlinePicture(rel: string, p: Placed): string {
  const w = Math.max(1, emu(p.width));
  const h = Math.max(1, emu(p.height));
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${p.id}" name="${p.name}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${graphic(rel, p.id, p.name, w, h)}</wp:inline></w:drawing></w:r>`
  );
}

export interface Anchor extends Placed {
  /** Points from the page's top-left corner. */
  x: number;
  y: number;
  /** Stamps lie behind the text, so the text under them stays easy to click. */
  behind?: boolean;
  /** Text flows around it (default: over it). */
  wrap?: boolean;
}

function anchor(p: Anchor, content: string): string {
  return (
    `<wp:anchor distT="0" distB="0" distL="${p.wrap ? 72000 : 0}" distR="${p.wrap ? 72000 : 0}" simplePos="0" relativeHeight="${251658240 + p.id}" behindDoc="${p.behind ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1">` +
    `<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${emu(p.x)}</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="page"><wp:posOffset>${emu(p.y)}</wp:posOffset></wp:positionV>` +
    `<wp:extent cx="${Math.max(1, emu(p.width))}" cy="${Math.max(1, emu(p.height))}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    (p.wrap ? '<wp:wrapSquare wrapText="bothSides"/>' : "<wp:wrapNone/>") +
    `<wp:docPr id="${p.id}" name="${p.name}"/>${content}</wp:anchor>`
  );
}

export function anchoredPicture(rel: string, p: Anchor): string {
  const w = Math.max(1, emu(p.width));
  const h = Math.max(1, emu(p.height));
  return `<w:r><w:drawing>${anchor(p, `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>${graphic(rel, p.id, p.name, w, h)}`)}</w:drawing></w:r>`;
}

/**
 * A text box at an exact place. Word 2010 and later, WPS and LibreOffice read the first form; the
 * VML copy is for everything older and for converters that only know that.
 */
export function textBox(p: Anchor, paragraphs: string, opts: { vertical?: boolean } = {}): string {
  const w = Math.max(1, emu(p.width));
  const h = Math.max(1, emu(p.height));
  const shape =
    '<wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/>' +
    `<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr>` +
    `<wps:txbx><w:txbxContent>${paragraphs}</w:txbxContent></wps:txbx>` +
    `<wps:bodyPr rot="0" vert="${opts.vertical ? "eaVert" : "horz"}" wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t" anchorCtr="0"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>`;
  const vml =
    `<w:pict><v:rect id="_x0000_s${1025 + p.id}" style="position:absolute;margin-left:${p.x.toFixed(1)}pt;margin-top:${p.y.toFixed(1)}pt;width:${p.width.toFixed(1)}pt;height:${p.height.toFixed(1)}pt;z-index:${p.id};` +
    'mso-position-horizontal-relative:page;mso-position-vertical-relative:page" filled="f" stroked="f">' +
    `<v:textbox inset="0,0,0,0"${opts.vertical ? ' style="layout-flow:vertical-ideographic"' : ""}><w:txbxContent>${paragraphs}</w:txbxContent></v:textbox></v:rect></w:pict>`;
  return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>${anchor(p, shape)}</w:drawing></mc:Choice><mc:Fallback>${vml}</mc:Fallback></mc:AlternateContent></w:r>`;
}

/** A straight line across or down the page. */
export function lineShape(p: Anchor, look: LineLook): string {
  const w = Math.max(0, emu(p.width));
  const h = Math.max(0, emu(p.height));
  const color = look.color ?? "000000";
  const shape =
    '<wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvCnPr/>' +
    `<wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
    `<a:ln w="${Math.max(3175, emu(look.width))}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${look.dashed ? '<a:prstDash val="dash"/>' : ""}</a:ln></wps:spPr><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic>`;
  const vml =
    `<w:pict><v:line id="_x0000_s${1025 + p.id}" style="position:absolute;z-index:${p.id};mso-position-horizontal-relative:page;mso-position-vertical-relative:page" ` +
    `from="${p.x.toFixed(1)}pt,${p.y.toFixed(1)}pt" to="${(p.x + p.width).toFixed(1)}pt,${(p.y + p.height).toFixed(1)}pt" strokecolor="#${color}" strokeweight="${Math.max(0.25, look.width).toFixed(2)}pt">${look.dashed ? '<v:stroke dashstyle="dash"/>' : ""}</v:line></w:pict>`;
  return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>${anchor(p, shape)}</w:drawing></mc:Choice><mc:Fallback>${vml}</mc:Fallback></mc:AlternateContent></w:r>`;
}
