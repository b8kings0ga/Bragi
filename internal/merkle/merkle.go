package merkle

import (
	"crypto/sha256"
	"encoding/hex"
	"sort"
)

type Proof struct {
	Leaf     string    `json:"leaf"`
	Root     string    `json:"root"`
	Siblings []Sibling `json:"siblings"`
}

type Sibling struct {
	Side string `json:"side"`
	Hash string `json:"hash"`
}

func Root(leaves []string) string {
	if len(leaves) == 0 {
		return ""
	}
	level := append([]string(nil), leaves...)
	sort.Strings(level)
	for len(level) > 1 {
		var next []string
		for i := 0; i < len(level); i += 2 {
			left := level[i]
			right := left
			if i+1 < len(level) {
				right = level[i+1]
			}
			next = append(next, hashPair(left, right))
		}
		level = next
	}
	return level[0]
}

func BuildProof(leaves []string, leaf string) Proof {
	level := append([]string(nil), leaves...)
	sort.Strings(level)
	proof := Proof{Leaf: leaf, Root: Root(leaves)}
	for len(level) > 1 {
		idx := indexOf(level, leaf)
		if idx < 0 {
			return Proof{Leaf: leaf, Root: proof.Root}
		}
		pair := idx ^ 1
		if pair >= len(level) {
			pair = idx
		}
		side := "right"
		if pair < idx {
			side = "left"
		}
		proof.Siblings = append(proof.Siblings, Sibling{Side: side, Hash: level[pair]})
		var next []string
		for i := 0; i < len(level); i += 2 {
			left := level[i]
			right := left
			if i+1 < len(level) {
				right = level[i+1]
			}
			next = append(next, hashPair(left, right))
		}
		leaf = next[idx/2]
		level = next
	}
	return proof
}

func Verify(proof Proof) bool {
	cur := proof.Leaf
	for _, sib := range proof.Siblings {
		if sib.Side == "left" {
			cur = hashPair(sib.Hash, cur)
		} else {
			cur = hashPair(cur, sib.Hash)
		}
	}
	return cur == proof.Root
}

func hashPair(left, right string) string {
	h := sha256.Sum256([]byte(left + right))
	return hex.EncodeToString(h[:])
}

func indexOf(values []string, value string) int {
	for i, v := range values {
		if v == value {
			return i
		}
	}
	return -1
}
