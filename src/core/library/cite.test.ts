import { describe, expect, it } from "vitest";
import { seedResources } from "@/core/data/seed";
import type { Citation } from "@/core/data/types";
import { authorsToText, bibliography, citationOf, formatReference, html, inText, parseAuthors, plainText, resourceKindFor } from "./cite";

const ref = (id: string) => citationOf(seedResources.find((r) => r.id === id)!);

describe("APA 7", () => {
  it("formats journal articles with DOI links", () => {
    const segs = formatReference(ref("res-hanahan2011"), "apa");
    expect(plainText(segs)).toBe(
      "Hanahan, D., & Weinberg, R. A. (2011). Hallmarks of Cancer: The Next Generation. Cell, 144(5), 646–674. https://doi.org/10.1016/j.cell.2011.02.013",
    );
    expect(segs.filter((s) => s.italic).map((s) => s.text)).toEqual(["Cell", "144"]);
    expect(html(segs)).toContain("<i>Cell</i>, <i>144</i>(5)");
  });

  it("lists up to twenty authors with an ampersand", () => {
    expect(plainText(formatReference(ref("res-jinek2012"), "apa"))).toMatch(
      /^Jinek, M\., Chylinski, K\., Fonfara, I\., Hauer, M\., Doudna, J\. A\., & Charpentier, E\. \(2012\)\./,
    );
    expect(plainText(formatReference(ref("res-singer1972"), "apa"))).toMatch(/^Singer, S\. J\., & Nicolson, G\. L\. \(1972\)/);
  });

  it("italicises book titles and names the publisher", () => {
    expect(plainText(formatReference(ref("res-openstax-bio2e"), "apa"))).toBe(
      "Clark, M. A., Douglas, M., & Choi, J. (2018). Biology 2e. OpenStax. https://openstax.org/details/books/biology-2e",
    );
  });

  it("handles missing authors and dates without inventing them", () => {
    const c: Citation = { type: "webpage", title: "Cell Membranes", "container-title": "Khan Academy", URL: "https://example.org/x" };
    expect(plainText(formatReference(c, "apa"))).toBe("Cell Membranes. (n.d.). Khan Academy. https://example.org/x");
    expect(inText(c, "apa")).toBe("(“Cell Membranes”, n.d.)");
  });

  it("cites in running text with locators", () => {
    expect(inText(ref("res-jinek2012"), "apa", "817")).toBe("(Jinek et al., 2012, p. 817)");
    expect(inText(ref("res-watson1953"), "apa", "737-738")).toBe("(Watson & Crick, 1953, pp. 737–738)");
    expect(inText(ref("res-singer1972"), "apa", "ch. 3")).toBe("(Singer & Nicolson, 1972, ch. 3)");
  });
});

describe("MLA 9", () => {
  it("formats articles and books", () => {
    expect(plainText(formatReference(ref("res-watson1953"), "mla"))).toBe(
      "Watson, J. D., and F. H. C. Crick. “Molecular Structure of Nucleic Acids: A Structure for Deoxyribose Nucleic Acid.” Nature, vol. 171, no. 4356, 1953, pp. 737–738, https://doi.org/10.1038/171737a0.",
    );
    expect(plainText(formatReference(ref("res-jinek2012"), "mla"))).toMatch(/^Jinek, Martin, et al\. “A Programmable/);
    expect(plainText(formatReference(ref("res-openstax-bio2e"), "mla"))).toBe(
      "Clark, Mary Ann, et al. Biology 2e. OpenStax, 2018, openstax.org/details/books/biology-2e.",
    );
    expect(inText(ref("res-jinek2012"), "mla", "p. 817")).toBe("(Jinek et al. 817)");
  });
});

describe("helpers", () => {
  it("sorts a bibliography by first author", () => {
    const list = bibliography(["res-watson1953", "res-hanahan2011", "res-jinek2012"].map(ref), "apa").map(plainText);
    expect(list.map((s) => s.slice(0, 6))).toEqual(["Hanaha", "Jinek,", "Watson"]);
  });

  it("edits authors as lines", () => {
    const names = parseAuthors("Doudna, Jennifer A.\nWorld Health Organization; Charpentier, Emmanuelle");
    expect(names).toEqual([
      { family: "Doudna", given: "Jennifer A." },
      { literal: "World Health Organization" },
      { family: "Charpentier", given: "Emmanuelle" },
    ]);
    expect(authorsToText(names)).toBe("Doudna, Jennifer A.\nWorld Health Organization\nCharpentier, Emmanuelle");
  });

  it("maps citation types to resource kinds", () => {
    expect(resourceKindFor("article-journal")).toBe("article");
    expect(resourceKindFor("chapter")).toBe("chapter");
    expect(resourceKindFor(undefined)).toBe("document");
  });
});
