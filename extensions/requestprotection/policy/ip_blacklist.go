package policy

import (
	"cmp"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const IPBlacklistKey = "RequestProtectionIPBlacklist"

var (
	SiteIPBlacklist = &IPBlacklist{}
	ErrIPRange      = common.NewMessage("Enter a valid IP or CIDR network address. A /0 range is not allowed.")
	ErrIPSelf       = common.NewMessage("This rule would block your current IP address.")
	ErrIPExists     = common.NewMessage("These addresses are already on the IP blacklist.")
	ErrIPCapacity   = common.NewMessage("The IP blacklist is full. Remove unused entries or shorten the reason.")
)

type IPBlacklistChange struct {
	Revision  int64    `json:"revision"`
	Action    string   `json:"action"`
	Addresses []string `json:"addresses"`
	Duration  string   `json:"duration"`
	Reason    string   `json:"reason"`
}

type IPBlock struct {
	Address   string `json:"address"`
	CreatedAt int64  `json:"created_at"`
	ExpiresAt int64  `json:"expires_at"`
	Reason    string `json:"reason,omitempty"`
}

// Only rules are persisted. A blocked request never writes to storage.
type ipRules struct {
	Revision int64     `json:"revision"`
	Items    []IPBlock `json:"items"`
}

type IPBlockView struct {
	IPBlock
	Hits      int64  `json:"hits"`
	LastHit   int64  `json:"last_hit"`
	LastRoute string `json:"last_route"`
}

type IPBlacklistView struct {
	Revision int64         `json:"revision"`
	Items    []IPBlockView `json:"items"`
}

type ipEntry struct {
	mu   sync.Mutex
	view IPBlockView
}

type ipIndex struct {
	revision int64
	entries  map[netip.Prefix]*ipEntry
	// Check only configured prefix lengths, most specific first.
	lengths []int
}

type IPBlacklist struct {
	mu    sync.Mutex
	index atomic.Pointer[ipIndex]
}

func ipPrefix(raw string) (netip.Prefix, error) {
	if addr, err := netip.ParseAddr(raw); err == nil && addr.Zone() == "" {
		addr = addr.Unmap()
		return netip.PrefixFrom(addr, addr.BitLen()), nil
	}
	p, err := netip.ParsePrefix(raw)
	if err != nil || p.Bits() == 0 || p != p.Masked() {
		return netip.Prefix{}, ErrIPRange
	}
	if p.Addr().Is4In6() {
		if p.Bits() <= 96 {
			return netip.Prefix{}, ErrIPRange
		}
		p = netip.PrefixFrom(p.Addr().Unmap(), p.Bits()-96)
	}
	return p, nil
}

// Load also handles periodic option sync. A stale reload must not undo a newer write.
func (b *IPBlacklist) Load(value string) error {
	var rules ipRules
	if err := common.UnmarshalJsonStr(value, &rules); err != nil {
		return err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	old := b.index.Load()
	if old != nil && rules.Revision <= old.revision {
		return nil
	}
	next := &ipIndex{revision: rules.Revision, entries: make(map[netip.Prefix]*ipEntry, len(rules.Items))}
	for _, item := range rules.Items {
		p, err := ipPrefix(item.Address)
		if err != nil {
			return err
		}
		entry := &ipEntry{view: IPBlockView{IPBlock: item}}
		if old != nil {
			if prev := old.entries[p]; prev != nil && prev.view.IPBlock == item {
				entry = prev
			}
		}
		next.entries[p] = entry
		if !slices.Contains(next.lengths, p.Bits()) {
			next.lengths = append(next.lengths, p.Bits())
		}
	}
	slices.Sort(next.lengths)
	slices.Reverse(next.lengths)
	b.index.Store(next)
	return nil
}

func (b *IPBlacklist) Blocked(clientIP, route string, now int64) bool {
	index := b.index.Load()
	if index == nil || len(index.entries) == 0 {
		return false
	}
	addr, err := netip.ParseAddr(clientIP)
	if err != nil {
		return false
	}
	addr = addr.Unmap()
	for _, bits := range index.lengths {
		if bits > addr.BitLen() {
			continue
		}
		entry := index.entries[netip.PrefixFrom(addr, bits).Masked()]
		if entry == nil || entry.view.ExpiresAt != 0 && entry.view.ExpiresAt <= now {
			continue
		}
		entry.mu.Lock()
		entry.view.Hits++
		if now >= entry.view.LastHit {
			entry.view.LastHit, entry.view.LastRoute = now, route
		}
		entry.mu.Unlock()
		return true
	}
	return false
}

func (b *IPBlacklist) View(now int64) IPBlacklistView {
	index := b.index.Load()
	view := IPBlacklistView{Items: []IPBlockView{}}
	if index == nil {
		return view
	}
	view.Revision = index.revision
	for _, entry := range index.entries {
		if entry.view.ExpiresAt == 0 || entry.view.ExpiresAt > now {
			entry.mu.Lock()
			view.Items = append(view.Items, entry.view)
			entry.mu.Unlock()
		}
	}
	slices.SortFunc(view.Items, func(a, b IPBlockView) int {
		return cmp.Or(cmp.Compare(b.CreatedAt, a.CreatedAt), cmp.Compare(a.Address, b.Address))
	})
	return view
}

func (b *IPBlacklist) Refresh(db *gorm.DB) error {
	var row option
	result := db.Where(clause.Eq{Column: "key", Value: IPBlacklistKey}).Limit(1).Find(&row)
	if result.Error != nil || result.RowsAffected == 0 {
		return result.Error
	}
	return b.Load(row.Value)
}

func (change IPBlacklistChange) validate(clientIP string, now int64) (map[string]bool, int64, error) {
	if len(change.Addresses) == 0 || len(change.Addresses) > 100 || utf8.RuneCountInString(change.Reason) > 120 || strings.ContainsRune(change.Reason, 0) {
		return nil, 0, ErrInvalid
	}
	var expires int64
	switch change.Action {
	case "block":
		switch change.Duration {
		case "1h":
			expires = now + 3600
		case "24h":
			expires = now + 86400
		case "7d":
			expires = now + 7*86400
		case "permanent":
		default:
			return nil, 0, ErrInvalid
		}
	case "unblock":
		if len(change.Addresses) != 1 {
			return nil, 0, ErrInvalid
		}
	default:
		return nil, 0, ErrInvalid
	}
	client, err := netip.ParseAddr(clientIP)
	if err != nil {
		return nil, 0, ErrInvalid
	}
	addresses := make(map[string]bool)
	for _, raw := range change.Addresses {
		p, err := ipPrefix(strings.TrimSpace(raw))
		if err != nil {
			return nil, 0, err
		}
		if change.Action == "block" && p.Contains(client.Unmap()) {
			return nil, 0, ErrIPSelf
		}
		address := p.String()
		if p.IsSingleIP() {
			address = p.Addr().String()
		}
		addresses[address] = true
	}
	return addresses, expires, nil
}

func (b *IPBlacklist) Change(db *gorm.DB, change IPBlacklistChange, actor int, clientIP string, now int64) error {
	change.Reason = strings.TrimSpace(change.Reason)
	addresses, expires, err := change.validate(clientIP, now)
	if err != nil {
		return err
	}
	var saved string
	err = db.Transaction(func(tx *gorm.DB) error {
		initial := option{Key: IPBlacklistKey, Value: "{}"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&initial).Error; err != nil {
			return err
		}
		var old option
		if err := tx.Where(clause.Eq{Column: "key", Value: IPBlacklistKey}).Take(&old).Error; err != nil {
			return err
		}
		var rules ipRules
		if err := common.UnmarshalJsonStr(old.Value, &rules); err != nil {
			return err
		}
		if rules.Revision != change.Revision {
			return ErrConflict
		}
		rules.Revision++
		var audits []Audit
		kept := rules.Items[:0]
		for _, item := range rules.Items {
			if item.ExpiresAt != 0 && item.ExpiresAt <= now {
				continue
			}
			if addresses[item.Address] {
				delete(addresses, item.Address)
				if change.Action == "unblock" {
					audits = append(audits, Audit{ActorID: actor, CreatedAt: now, Action: "ip_unblock", SubjectID: item.Address, Revision: rules.Revision})
					continue
				}
			}
			kept = append(kept, item)
		}
		rules.Items = kept
		if change.Action == "block" {
			if len(addresses) == 0 {
				return ErrIPExists
			}
			for address := range addresses {
				rules.Items = append(rules.Items, IPBlock{Address: address, CreatedAt: now, ExpiresAt: expires, Reason: change.Reason})
				audits = append(audits, Audit{ActorID: actor, CreatedAt: now, Action: "ip_block", SubjectID: address, Note: strings.TrimSpace(change.Duration + " " + change.Reason), Revision: rules.Revision})
			}
		} else if len(audits) == 0 {
			return gorm.ErrRecordNotFound
		}
		encoded, err := common.Marshal(rules)
		if err != nil {
			return err
		}
		// Respect the smallest supported TEXT capacity before writing the entire list.
		if len(encoded) > 65535 {
			return ErrIPCapacity
		}
		saved = string(encoded)
		result := tx.Model(&option{}).Where(clause.Eq{Column: "key", Value: IPBlacklistKey}).Where("value = ?", old.Value).Update("value", saved)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrConflict
		}
		return tx.Create(&audits).Error
	})
	if err != nil {
		return err
	}
	return b.Load(saved)
}
