package com.autoheal.controller;

import com.autoheal.entity.HealingRecord;
import com.autoheal.service.HealingService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/heal")
@CrossOrigin(origins = "*")
@Slf4j
public class HealingController {

    private final HealingService healingService;

    public HealingController(HealingService healingService) {
        this.healingService = healingService;
    }

    @PostMapping
    public Map<String, Object> heal(@RequestBody HealingRecord record) {
        log.info("POST /api/heal — user_id: {}, company_code: {}",
                record.getUserId(), record.getCompanyCode());
        return healingService.processHealing(record);
    }
}
