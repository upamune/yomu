// 256-unit coordinates for both the portable vectors and Icon Composer layers.
const layer = (name, color, path, mono = path) => ({ name, color, path, mono });
export const proposals = {
  C1: {
    name: "朱の栞",
    background: "#FAF9F4",
    layers: [
      layer("spine", "#E6E5DE", "M-64-64H33V320H-64Z", ""),
      layer(
        "bookmark",
        "#F42C1B",
        "M122-64H202V186Q202 191 198 188L162 161 126 188Q122 191 122 186Z",
      ),
    ],
  },
  C2: {
    name: "薄紙",
    background: "#FF3C2A",
    layers: [
      layer(
        "back",
        "#FF9280",
        "M41 84Q37 69 52 65L112 49Q128 45 132 61L160 159Q162 165 156 163L112 151 80 188Q76 192 74 186Z",
        "M41 84Q37 69 52 65L107 51L83 184Q76 192 74 186Z",
      ),
      layer(
        "front",
        "#FFF8EE",
        "M122 52Q125 36 141 39L199 50Q215 53 212 69L187 204Q186 210 181 205L146 167 100 191Q94 194 96 187Z",
      ),
    ],
  },
  C3: {
    name: "折り返し",
    background: "#18191D",
    layers: [
      layer(
        "fold",
        "#AE1C13",
        "M34 115L91 53Q98 45 108 45H193L125 115Z",
        "M34 115L83 62Q90 54 92 53L72 115Z",
      ),
      layer(
        "bookmark",
        "#FF4935",
        "M102 59Q107 45 123 45H211L158 213Q156 219 152 214L116 171 55 210Q49 214 51 207Z",
      ),
    ],
  },
  I: {
    name: "朝刊",
    background: "#FFF9ED",
    layers: [
      layer(
        "sun",
        "#FF4623",
        "M70 119A58 58 0 1 1 186 119Q155 124 128 144Q104 124 70 119Z",
      ),
      layer(
        "pages",
        "#171C21",
        "M34 129Q86 128 128 161Q170 128 222 129V178Q171 179 128 211Q85 179 34 178Z",
      ),
    ],
  },
  J: {
    name: "ページ",
    background: "#164DFC",
    layers: [
      layer(
        "under",
        "#8FCAFF",
        "M39 70Q128 133 217 70V168Q128 233 39 168Z",
        "M39 146Q128 211 217 146V168Q128 233 39 168Z",
      ),
      layer("leaf", "#FFFFFF", "M39 55Q125 125 217 55V131Q128 196 39 131Z"),
    ],
  },
  K: {
    name: "行間",
    background: "#D8FA58",
    layers: [
      layer(
        "lines",
        "#14160E",
        "M47 61H209A36 36 0 0 1 173 97H47ZM47 111H209A36 36 0 0 1 173 147H47ZM47 161H153A36 36 0 0 1 117 197H47Z",
      ),
    ],
  },
};
