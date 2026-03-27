package com.autoheal.repository;

import com.autoheal.entity.HealingRecord;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface HealingRepository extends JpaRepository<HealingRecord, Long> {
    
}
